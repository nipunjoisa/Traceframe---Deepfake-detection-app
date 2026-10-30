// Layer 1 (frozen layer1_v1, tag layer1-v1.1) engine adapter.
//
// Order of attempts: the warm HTTP service (services/layer1), then, only if the service is
// unreachable, a one-shot `python -m dfd.infer`. Anything else (timeout, HTTP error, schema reject)
// is an error the analyzer turns into INCONCLUSIVE with the reason. Layer 1's output is mapped to
// the platform vocabulary here; normalize.js then wraps it like every other engine.
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import os from 'node:os';
import path from 'node:path';
import axios from 'axios';

const exec = promisify(execFile);

export const LAYER1_FROZEN = {
  tag: 'layer1-v1.1',
  checkpoint_sha256: '5b561418cebbc4940febddc1bc2c7786564049b5a04b2be78a1d8bbe617d50c8',
  schema_version: 'layer1.infer/2',
  threshold_logit: 1.963,
  temperature: 1.354,
};

// The encoder build the r2 re-encode, the calibration and every Layer 1 number were produced on.
export const LAYER1_REFERENCE_BUILD = {
  ffmpeg: 'ffmpeg version 9.0.2',
  libx264: 'core 165 r3222 b35605a',
};

// Measured limitations of this exact checkpoint (reports/layer1_freeze/layer1_v1/MODEL_CARD.md, m40, m44).
// They travel with every Layer 1 result and are shown on its card.
export const LAYER1_LIMITATIONS = [
  'Preliminary research model, one engine among several: not authoritative and not a validated product.',
  'NOT_DETECTED from Layer 1 is weak evidence and does not clear a clip. On commercial closed-source generators (Grok Imagine, Kling 3.0, Veo 3.1, Wan 2.6) it is at chance: pooled AUC 0.483 (95% CI 0.441 to 0.520). At the operating threshold it flags about 12% of Wan 2.6 fakes and under 1% of Grok Imagine, Kling 3.0 and Veo 3.1 fakes (DF26, evaluation only).',
  'In-domain recall is limited even on its own benchmarks: at the operating threshold it detects about 81% of fakes on its scene test set, 55% on Mora (held out) and CoCoVideo test, 81% on Jimeng (held out), but only 36% on face test_seen and 50% on the held-out simswap face method (dfd-v2 m40, frozen 12k checkpoint). A miss is common, including on faces of the kind it was trained on.',
  'On held-out generators from its own training benchmarks the AUC is 0.93 (Mora) and 0.84 (Jimeng); this does not carry over to generators outside those benchmarks.',
  'False-positive rate on real video varies by source, from about 0.01 to 0.28 against a 0.05 target (0.28 on CoCoVideo Jimeng reals): the operating threshold does not transfer across datasets.',
  'The frozen checkpoint is a single training seed (seed 0); AUC on held-out generators varies by up to 0.10 between seeds.',
  'Face evidence rests on a single face-data family (FF++ / DF40 origin); there is no evidence for other face sources.',
  'The re-encode step is only reproducible on the reference encoder build; scores shift on other builds (see warnings on this result).',
];

const SHIFT_NOTE = 'Scores may shift by ~0.39 logit on a different encoder build';

const text = (value, max = 200) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);
const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

// "ffmpeg version 9.0.2 Copyright (c) ..." -> "ffmpeg version 9.0.2"
function ffmpegVersion(buildString) {
  const value = text(buildString, 300);
  return value ? value.split(' Copyright')[0].trim() : null;
}

// Compares the encoder build Layer 1 actually used (from its own provenance block) with the
// reference. Never blocks: returns a warning string, or null when the builds match.
export function encoderGuardWarning(provenance, reference = LAYER1_REFERENCE_BUILD) {
  const usedFfmpeg = ffmpegVersion(provenance?.ffmpeg);
  const usedX264 = text(provenance?.libx264, 100);
  const used = `${usedFfmpeg ?? 'ffmpeg unknown'} / libx264 ${usedX264 ?? 'unknown'}`;
  const ref = `${reference.ffmpeg} / libx264 ${reference.libx264}`;
  if (usedFfmpeg === reference.ffmpeg && usedX264 === reference.libx264) return null;
  return `${SHIFT_NOTE}; this result was produced on ${used} against reference ${ref}.`;
}

const MARGIN_SATURATION_LOGITS = 4;

export class Layer1SchemaError extends Error {}

// Validates a layer1.infer/2 document and maps it to the response the normalizer reads.
// Throws Layer1SchemaError (-> INCONCLUSIVE) on anything unexpected.
export function toAdapterResponse(doc, via = 'service') {
  const bad = (why) => {
    throw new Layer1SchemaError(`Layer 1 output rejected: ${why}`);
  };
  if (!doc || typeof doc !== 'object') bad('not a JSON object');
  if (doc.schema_version !== LAYER1_FROZEN.schema_version) bad(`schema_version ${JSON.stringify(doc.schema_version)} is not ${LAYER1_FROZEN.schema_version}`);
  if (doc.checkpoint_sha256 !== LAYER1_FROZEN.checkpoint_sha256) bad('checkpoint is not the frozen layer1_v1');
  if (doc.calibrated !== true) bad('output is not calibrated');
  const r = Array.isArray(doc.results) && doc.results.length === 1 ? doc.results[0] : bad('expected exactly one result');
  if (r.status === 'error') bad(`inference error: ${text(r.error, 200) ?? 'no detail'}`);
  if (r.status !== 'ok') bad('result status is not ok');
  if (!['fake', 'real'].includes(r.decision)) bad(`unknown decision ${JSON.stringify(r.decision)}`);
  const logit = finite(r.logit), pFake = finite(r.p_fake), threshold = finite(r.threshold_logit), temperature = finite(r.temperature);
  if (logit === null || threshold === null || temperature === null || pFake === null || pFake < 0 || pFake > 1) bad('missing or out-of-range numeric fields');
  const confidence = finite(r.confidence);
  if (confidence === null) bad('confidence missing');

  const fake = r.decision === 'fake';
  const flagged = `video logit ${logit.toFixed(2)} ${fake ? 'above' : 'at or below'} the operating threshold ${threshold.toFixed(3)} (95% real TPR on the pooled validation sets)`;
  const finding = fake
    ? `Layer 1 flagged synthetic content: ${flagged}. Preliminary research model; read with its limitations.`
    : `Layer 1 did not flag this clip: ${flagged}. This is weak evidence, not a clearance; see limitations.`;

  const encoderWarning = encoderGuardWarning(doc.provenance);
  const prov = doc.provenance ?? {};
  const warnings = [...(Array.isArray(r.warnings) ? r.warnings.map((w) => text(w, 300)).filter(Boolean) : []), ...(encoderWarning ? [encoderWarning] : [])];

  return {
    outcome: fake ? 'DETECTED' : 'NOT_DETECTED',
    // Confidence in the stated decision, max(p, 1-p): a real call with p(fake) 0.19 is 0.81.
    // (Layer 1's own `confidence` field is relative to its operating threshold, not this.)
    decision_confidence: Math.max(pFake, 1 - pFake),
    // Margin from Layer 1's own decision boundary: logit distance to the 1.963 operating threshold,
    // saturating at 4 logits. Anything within 0.8 logit (margin < 0.2) is a marginal read.
    margin: Math.min(1, Math.abs(logit - threshold) / MARGIN_SATURATION_LOGITS),
    finding,
    raw_score: pFake,
    raw_score_label: `Layer 1 p(fake) after temperature scaling (T ${temperature.toFixed(3)}); it is not a probability on this platform, which has no registered calibration for Layer 1, and it is not a confidence in the outcome shown`,
    ood_score: finite(r.ood_score),
    model_version: `${text(r.model_version, 80) ?? 'unreported'} (${LAYER1_FROZEN.tag}, CLIP ViT-B/16)`,
    model_hash: doc.checkpoint_sha256,
    evidence: [
      { metric: 'video_logit', value: Number(logit.toFixed(4)) },
      { metric: 'operating_threshold_logit', value: Number(threshold.toFixed(4)) },
      { metric: 'temperature', value: Number(temperature.toFixed(4)) },
      { metric: 'p_fake_temperature_scaled', value: Number(pFake.toFixed(4)) },
      ...(finite(r.ood_score) !== null ? [{ metric: 'unseen_content_score_raw', value: Number(r.ood_score.toFixed(2)) }] : []),
      ...(finite(r.ood_p95_val) !== null ? [{ metric: 'unseen_content_in_sample_p95', value: Number(r.ood_p95_val.toFixed(2)) }] : []),
    ],
    limitations: LAYER1_LIMITATIONS,
    warnings,
    runtime: {
      called_via: via,
      device: text(doc.device, 20),
      recipe: text(doc.recipe, 10),
      ffmpeg: ffmpegVersion(prov.ffmpeg),
      libx264: text(prov.libx264, 100),
      torch: text(prov.torch, 30),
      open_clip: text(prov.open_clip, 30),
      reference_ffmpeg: LAYER1_REFERENCE_BUILD.ffmpeg,
      reference_libx264: LAYER1_REFERENCE_BUILD.libx264,
      encoder_matches_reference: !encoderWarning,
      checkpoint_sha256: doc.checkpoint_sha256,
      sidecar_sha256: text(doc.sidecar_sha256, 80),
      inference_seconds: finite(r.timing_s?.total),
    },
  };
}

// Connection-level failures where trying the subprocess makes sense.
const CONNECTION_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN']);
export const isConnectionFailure = (error) => !error.response && CONNECTION_CODES.has(error.code);

export function layer1Config(env = process.env) {
  const home = os.homedir();
  return {
    url: String(env.LAYER1_API_URL ?? '').trim(),
    python: env.LAYER1_PYTHON || path.join(home, '.venvs', 'dfd-v2', 'bin', 'python'),
    repo: env.LAYER1_REPO || path.join(home, 'projects', 'dfd-v2'),
    checkpoint: env.LAYER1_CHECKPOINT || path.join(home, 'dfd-data', 'frozen', 'layer1_v1', 'best.pt'),
    dataRoot: env.DFD_DATA_ROOT || path.join(home, 'dfd-data'),
    subprocessEnabled: String(env.LAYER1_SUBPROCESS ?? 'on').toLowerCase() !== 'off',
  };
}

async function viaService(file, config, timeoutMs) {
  const { size } = await fs.stat(file);
  const headers = { 'Content-Type': 'application/octet-stream', 'Content-Length': size };
  const { data } = await axios.post(config.url, createReadStream(file), { headers, timeout: timeoutMs, maxBodyLength: Infinity });
  return data;
}

async function viaSubprocess(file, config, timeoutMs) {
  const out = path.join(os.tmpdir(), `traceframe-layer1-${crypto.randomUUID()}.json`);
  const env = { ...process.env, DFD_DATA_ROOT: config.dataRoot, HF_HUB_OFFLINE: '1', PYTHONDONTWRITEBYTECODE: '1' };
  try {
    await exec(config.python, ['-m', 'dfd.infer', file, '--checkpoint', config.checkpoint, '--out', out], { cwd: config.repo, env, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }).catch(async (error) => {
      // Exit code 1 means "some video failed" but the JSON is still written and is checked below.
      if (error.code !== 1) throw error;
    });
    return JSON.parse(await fs.readFile(out, 'utf8'));
  } finally {
    await fs.rm(out, { force: true });
  }
}

// Returns { response, via } on success. Throws with a readable reason otherwise.
export async function analyseLayer1(file, { env = process.env, timeoutMs = 120000, post = viaService, spawn = viaSubprocess } = {}) {
  const config = layer1Config(env);
  const reasons = [];
  if (config.url) {
    try {
      return { response: toAdapterResponse(await post(file, config, timeoutMs), 'service'), via: 'service' };
    } catch (error) {
      if (error instanceof Layer1SchemaError) throw error;
      if (!isConnectionFailure(error)) {
        const timedOut = error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT';
        throw new Error(timedOut ? `Layer 1 service timed out after ${timeoutMs} ms` : `Layer 1 service error: ${String(error.response?.data?.detail ?? error.message).slice(0, 180)}`);
      }
      reasons.push(`service unreachable (${error.code})`);
    }
  }
  if (!config.subprocessEnabled) throw new Error(`Layer 1 unavailable: ${reasons.join('; ') || 'no service URL'}; subprocess fallback is disabled`);
  try {
    return { response: toAdapterResponse(await spawn(file, config, timeoutMs), 'subprocess'), via: 'subprocess' };
  } catch (error) {
    if (error instanceof Layer1SchemaError) throw error;
    const detail = error.killed || error.signal ? `timed out after ${timeoutMs} ms` : String(error.stderr || error.message).trim().split('\n').slice(-1)[0].slice(0, 180);
    throw new Error(`Layer 1 unavailable: ${[...reasons, `subprocess failed (${detail})`].join('; ')}`);
  }
}

// True when neither route could even be attempted (nothing configured and no interpreter present).
export async function layer1Configured(env = process.env) {
  const config = layer1Config(env);
  if (config.url) return true;
  if (!config.subprocessEnabled) return false;
  try {
    await fs.access(config.python);
    await fs.access(config.checkpoint);
    return true;
  } catch {
    return false;
  }
}
