// NVIDIA Synthetic Video Detector, called through NVIDIA's hosted API. This is the one engine whose video leaves this
// computer, so it runs only when NVIDIA_API_KEY is set, and the upload screen says so.
//
// What NVIDIA's documentation requires (read 3 Nov 2026; see docs/integrate-sentinel-2026-11-03.md):
//   - Transport: bidirectional gRPC, nvidia.maxine.syntheticvideodetector.v1, target grpc.nvcf.nvidia.com:443, TLS.
//   - Metadata: "authorization: Bearer <key>" and "function-id: <NVCF function id>".
//   - Request: one file per call, streamed as chunks (the client uses 1 MiB).
//   - Input: MP4 with H.264, no variable frame rate. Audio is optional and is not used.
//   - Response: a stream of clip results and keepalives, then one final result (logit, probability, total_clips).
//   - Threshold: "The default classification threshold is 0.3" (nim-clients synthetic-video-detector docs/v1.md).
//   - No file size or duration limit is documented. The limits below are TraceFrame's own, not NVIDIA's.
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { once } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

const exec = promisify(execFile);
const PROTO_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'protos');
const PROTO_FILE = 'nvidia/maxine/syntheticvideodetector/v1/syntheticvideodetector.proto';

export const KEY_ENV = 'NVIDIA_API_KEY';
export const DEFAULT_TARGET = 'grpc.nvcf.nvidia.com:443';
// From the model's API page on build.nvidia.com (its example command and nvcfFunctionId). Not a secret.
export const DEFAULT_FUNCTION_ID = '847b6e53-0133-452d-ab85-d7acf3ace723';
export const THRESHOLD = 0.3;
export const THRESHOLD_SOURCE = "NVIDIA's documented default (nim-clients synthetic-video-detector docs/v1.md, scripts/v1/constants.py)";
export const API_VERSION = 'nvidia.maxine.syntheticvideodetector.v1 (hosted; NVIDIA reports no model version)';
export const CHUNK_BYTES = 1024 * 1024;
const DEFAULT_MAX_MB = 100;
const DEFAULT_MAX_SECONDS = 300;

export const NOT_CONFIGURED_MESSAGE = 'Not configured: needs NVIDIA_API_KEY. The engine did not run and nothing was uploaded to NVIDIA.';
export const NOT_REQUESTED_MESSAGE = 'Not requested for this upload';
export const UPLOAD_CHECKBOX_LABEL = "Also analyse with NVIDIA's hosted detector";
export const UPLOAD_NOTICE = 'Uploads the video to NVIDIA. Demo use only. Do not use on videos that show faces, instead report as INCONCLUSIVE and let the other engines work on videos that use faces.  Results must not be published.';
export const RAW_SCORE_LABEL = `the probability NVIDIA's detector reported, compared with its documented default threshold of ${THRESHOLD}. It is uncalibrated on this platform and is not a probability that the clip is fake.`;

export const nvidiaKey = (env = process.env) => String(env[KEY_ENV] ?? '').trim();
export const nvidiaConfigured = (env = process.env) => Boolean(nvidiaKey(env));

// TLS always, except a loopback target used by the tests. The key is never sent in clear to another machine.
export const isLoopback = (target) => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(target);

function positive(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

let serviceClass = null;
function detectorService() {
  if (serviceClass) return serviceClass;
  const definition = protoLoader.loadSync(PROTO_FILE, { includeDirs: [PROTO_ROOT], keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true });
  serviceClass = grpc.loadPackageDefinition(definition).nvidia.maxine.syntheticvideodetector.v1.SyntheticVideoDetectorService;
  return serviceClass;
}

const fail = (message, extra = {}) => Object.assign(new Error(message), { readable: true, ...extra });

export const RETRY_DELAY_MS = 20000;
// A retry is pointless with less than this left after the wait: the upload itself needs time.
const RETRY_MIN_BUDGET_MS = 30000;

export const CAPACITY_MESSAGE = 'NVIDIA says the trial is out of capacity: rate limit or credits. Check your credits on build.nvidia.com or retry in a few minutes.';
export const FORMAT_OR_SIZE_MESSAGE = 'NVIDIA rejected the video format or size.';
export const KEY_MESSAGE = 'NVIDIA did not accept the API key.';
export const NO_ANSWER_MESSAGE = 'NVIDIA did not answer in time.';

// gRPC itself reports an oversize message as RESOURCE_EXHAUSTED, so the status alone cannot tell size from credits.
const SIZE_DETAIL = /too (large|big|long)|larger than|(size|length|duration).{0,40}(limit|exceed|max)|(exceed\w*|max\w*).{0,40}(size|length|duration)|payload|\b413\b/i;
const FORMAT_DETAIL = /(unsupported|invalid|unrecogni[sz]ed|bad|not supported).{0,40}(format|codec|container|video|frame rate)|(format|codec|container).{0,40}(not supported|unsupported|invalid)|variable frame rate/i;

const megabytes = (bytes) => `${Number((bytes / 1048576).toFixed(1))} MB`;

// The limit NVIDIA states in its error detail, if any. Only the number and unit are kept, never the detail's text.
export function statedLimit(details) {
  const text = String(details ?? '');
  const grpcSizes = text.match(/\(\s*\d{1,15}\s*vs\.?\s*(\d{1,15})\s*\)/); // "Received message larger than max (N vs. M)"
  if (grpcSizes) return megabytes(Number(grpcSizes[1]));
  const stated = text.match(/(?:limit|max(?:imum)?)\D{0,30}(\d{1,9}(?:\.\d{1,3})?)\s*(bytes?|kb|mb|gb|seconds?|s)\b/i);
  if (!stated) return null;
  const unit = stated[2].toLowerCase();
  if (unit.startsWith('byte')) return megabytes(Number(stated[1]));
  if (unit.startsWith('s')) return `${stated[1]} s`;
  return `${stated[1]} ${unit.toUpperCase()}`;
}

// A gRPC error to what the report says. NVIDIA's detail text only steers the choice and supplies a limit: it is never
// repeated or logged, so nothing unexpected reaches the report. `status` is always a name from gRPC's own list.
export function classifyGrpcError(error) {
  const status = typeof error?.code === 'number' && typeof grpc.status[error.code] === 'string' ? grpc.status[error.code] : 'UNKNOWN';
  if (status === 'UNAUTHENTICATED' || status === 'PERMISSION_DENIED') return { status, message: KEY_MESSAGE, retry: false };
  if (status === 'DEADLINE_EXCEEDED' || status === 'UNAVAILABLE') return { status, message: NO_ANSWER_MESSAGE, retry: false };
  const details = String(error?.details ?? '');
  const tooLarge = SIZE_DETAIL.test(details);
  if (status === 'INVALID_ARGUMENT' || tooLarge || FORMAT_DETAIL.test(details)) {
    const limit = statedLimit(details);
    return { status, message: limit ? `${FORMAT_OR_SIZE_MESSAGE} NVIDIA's stated limit: ${limit}.` : FORMAT_OR_SIZE_MESSAGE, retry: false };
  }
  if (status === 'RESOURCE_EXHAUSTED') return { status, message: CAPACITY_MESSAGE, retry: true };
  return { status, message: `NVIDIA returned an error (${status}).`, retry: false };
}

// Streams one file and collects the response. Resolves with what the server sent; rejects with a readable message.
export async function callDetector({ file, apiKey, target = DEFAULT_TARGET, functionId = DEFAULT_FUNCTION_ID, timeoutMs }) {
  const Service = detectorService();
  const credentials = isLoopback(target) ? grpc.credentials.createInsecure() : grpc.credentials.createSsl();
  const client = new Service(target, credentials, { 'grpc.max_receive_message_length': 64 * 1024 * 1024 });
  const metadata = new grpc.Metadata();
  metadata.set('authorization', `Bearer ${apiKey}`);
  metadata.set('function-id', functionId);
  const stop = new AbortController();
  try {
    return await new Promise((resolve, reject) => {
      const call = client.DetectSyntheticVideo(metadata, { deadline: Date.now() + timeoutMs });
      let finalResult = null;
      let clips = 0;
      call.on('data', (message) => {
        if (message.stream_output === 'final_result') finalResult = message.final_result;
        else if (message.stream_output === 'clip_result') clips += 1;
      });
      call.on('error', (error) => {
        stop.abort();
        const { status, message, retry } = classifyGrpcError(error);
        reject(fail(message, { grpcStatus: status, retry }));
      });
      call.on('end', () => { stop.abort(); resolve({ finalResult, clips }); });
      (async () => {
        for await (const chunk of createReadStream(file, { highWaterMark: CHUNK_BYTES, signal: stop.signal })) {
          if (!call.write({ video_file_data: chunk })) await once(call, 'drain', { signal: stop.signal });
        }
        call.end();
      })().catch((error) => {
        // After the call has ended or failed, the aborted read is expected. Anything else is a local read failure.
        if (stop.signal.aborted) return;
        call.cancel();
        reject(fail(`Could not read the video to send it: ${error.code ?? 'read error'}.`));
      });
    });
  } finally {
    client.close();
  }
}

// Only NVIDIA's own numbers, and only if they are internally consistent. proto3 turns a missing number into 0, so
// total_clips and the documented relation probability = expit(logit) are what separate a real answer from an empty one.
export function readFinalResult(finalResult) {
  if (!finalResult) throw fail('NVIDIA ended the response without a final result.');
  const { logit, probability, total_clips: totalClips } = finalResult;
  if (![logit, probability, totalClips].every((v) => typeof v === 'number' && Number.isFinite(v))) throw fail('NVIDIA returned a malformed result.');
  if (!Number.isInteger(totalClips) || totalClips < 1) throw fail('NVIDIA returned a result covering no clips.');
  if (probability < 0 || probability > 1) throw fail('NVIDIA returned a probability outside 0 to 1.');
  if (Math.abs(1 / (1 + Math.exp(-logit)) - probability) > 0.01) throw fail('NVIDIA returned a logit and probability that do not match.');
  return { logit, probability, totalClips };
}

// Decision against NVIDIA's threshold, plus the margin the platform's uncalibrated-engine gate reads:
// the distance from the threshold as a share of the distance to that side's limit (0 on the threshold, 1 at 0 or 1).
export function mapVerdict(probability, threshold = THRESHOLD) {
  const detected = probability > threshold;
  return { outcome: detected ? 'DETECTED' : 'NOT_DETECTED', margin: detected ? (probability - threshold) / (1 - threshold) : (threshold - probability) / threshold };
}

// The stream facts the hosted API cares about.
async function streamFacts(file) {
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,avg_frame_rate,r_frame_rate:format=format_name', '-of', 'json', file]);
  const data = JSON.parse(stdout);
  const stream = data.streams?.[0] ?? {};
  const rate = (text) => { const [n, d] = String(text ?? '0/0').split('/').map(Number); return d ? n / d : 0; };
  const average = rate(stream.avg_frame_rate);
  const nominal = rate(stream.r_frame_rate);
  return {
    codec: stream.codec_name ?? null,
    isMp4: /\bmp4\b/.test(String(data.format?.format_name ?? '')),
    fps: average || nominal,
    // ffprobe's two rates differ on variable-frame-rate video. A false alarm costs only a re-encode, and is disclosed.
    variable: average > 0 && nominal > 0 && Math.abs(average - nominal) / nominal > 0.01,
  };
}

// Always produces a temporary video-only MP4: audio is not used by the detector, so it is not uploaded. Compliant
// video is copied untouched; anything else is re-encoded, which NVIDIA warns can reduce accuracy, so it is disclosed.
export async function prepareUpload(file, { timeoutMs = 60000 } = {}) {
  const facts = await streamFacts(file);
  const copy = facts.codec === 'h264' && facts.isMp4 && !facts.variable;
  const out = path.join(os.tmpdir(), `traceframe-nvidia-${crypto.randomUUID()}.mp4`);
  const encode = copy
    ? ['-c:v', 'copy']
    : ['-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-fps_mode', 'cfr', ...(facts.fps > 0 ? ['-r', String(Math.min(60, Math.round(facts.fps)) || 25)] : [])];
  try {
    await exec('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-i', file, '-map', '0:v:0', '-an', '-sn', '-dn', ...encode, '-movflags', '+faststart', out], { timeout: timeoutMs });
  } catch (error) {
    await fs.rm(out, { force: true });
    throw error;
  }
  const reason = facts.codec !== 'h264' ? `${facts.codec ?? 'unknown'} video` : facts.variable ? 'variable frame rate' : 'a non-MP4 container';
  return { path: out, reencoded: !copy, reason: copy ? null : reason, from: copy ? null : facts.codec };
}

// Runs the engine. Returns fields for the analyzer's engine result and never throws.
// `requested` is the per-upload opt-in. It defaults to false and must be exactly true, so a caller that does not pass
// the choice sends nothing. This is the only path to callDetector. `onSend` fires immediately before each upload attempt;
// `onStatus` receives the gRPC status name of each attempt, for the audit panel.
export async function analyseNvidiaSvd(file, { metadata = {}, timeoutMs = 145000, env = process.env, detect = callDetector, requested = false, onSend = () => {}, onStatus = () => {}, sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }), log = console.warn } = {}) {
  const apiKey = nvidiaKey(env); // read at call time only; never stored, logged or returned
  if (!apiKey) return { execution_status: 'UNAVAILABLE', finding: NOT_CONFIGURED_MESSAGE };
  if (requested !== true) return { execution_status: 'NOT_REQUESTED', finding: NOT_REQUESTED_MESSAGE };

  const outOfRange = (why) => ({
    response: { applicability: 'OUT_OF_VALIDATED_RANGE', applicability_reason: why, range_note: `Not sent to NVIDIA: ${why}. This limit is TraceFrame's own; NVIDIA documents none.`, model_version: API_VERSION },
  });
  const maxSeconds = positive(env.NVIDIA_SVD_MAX_SECONDS, DEFAULT_MAX_SECONDS);
  const maxBytes = positive(env.NVIDIA_SVD_MAX_MB, DEFAULT_MAX_MB) * 1024 * 1024;
  if (metadata.duration_seconds > maxSeconds) return outOfRange(`the video is longer than ${maxSeconds} s (NVIDIA_SVD_MAX_SECONDS)`);

  const started = Date.now();
  let upload = null;
  try {
    upload = await prepareUpload(file, { timeoutMs: Math.max(1000, Math.floor(timeoutMs / 2)) });
    const { size } = await fs.stat(upload.path);
    if (size > maxBytes) return outOfRange(`the prepared video is larger than ${Math.round(maxBytes / 1048576)} MB (NVIDIA_SVD_MAX_MB)`);

    const target = String(env.NVIDIA_SVD_TARGET || DEFAULT_TARGET).trim();
    const remaining = () => timeoutMs - (Date.now() - started);
    const attempt = async () => {
      onSend();
      try {
        const reply = await detect({
          file: upload.path,
          apiKey,
          target,
          functionId: String(env.NVIDIA_SVD_FUNCTION_ID || DEFAULT_FUNCTION_ID).trim(),
          timeoutMs: Math.max(1000, remaining()),
        });
        onStatus('OK');
        return reply;
      } catch (error) {
        if (error.grpcStatus) {
          onStatus(error.grpcStatus);
          log(`[nvidia_svd] gRPC status ${error.grpcStatus}`);
        }
        throw error;
      }
    };
    let answer;
    try {
      answer = await attempt();
    } catch (error) {
      // Once only, and never for a video rejected as too large (classifyGrpcError sets retry to false for those).
      if (!error.retry || remaining() - RETRY_DELAY_MS < RETRY_MIN_BUDGET_MS) throw error;
      log(`[nvidia_svd] retrying once in ${RETRY_DELAY_MS / 1000} s`);
      await sleep(RETRY_DELAY_MS);
      answer = await attempt();
    }
    const { logit, probability, totalClips } = readFinalResult(answer.finalResult);
    const { outcome, margin } = mapVerdict(probability);
    const said = outcome === 'DETECTED' ? 'above' : 'at or below';
    return {
      response: {
        outcome,
        p_fake: probability,
        margin,
        model_version: API_VERSION,
        finding: `NVIDIA's hosted detector reported probability ${probability.toFixed(3)} over ${totalClips} clip(s), ${said} its documented default threshold of ${THRESHOLD}.`,
        raw_score_label: RAW_SCORE_LABEL,
        evidence: [
          { metric: 'probability', value: Number(probability.toFixed(4)) },
          { metric: 'logit', value: Number(logit.toFixed(4)) },
          { metric: 'clips_analysed', value: totalClips },
          { metric: 'threshold', value: THRESHOLD },
          { metric: 'threshold_source', value: THRESHOLD_SOURCE },
          { metric: 'video_sent', value: upload.reencoded ? `re-encoded to H.264 MP4 (was ${upload.reason}), audio removed` : 'original H.264 video stream, audio removed' },
        ],
        warnings: [
          ...(isLoopback(target) ? ['TEST: this answer came from a local test server, not from NVIDIA. The number is test data.'] : []),
          ...(upload.reencoded ? [`This clip was re-encoded before upload because NVIDIA's hosted API takes only constant-frame-rate H.264 MP4 (it was ${upload.reason}). NVIDIA warns that re-encoding may reduce detection accuracy.`] : []),
        ],
      },
    };
  } catch (error) {
    const finding = error.readable ? error.message : upload ? 'NVIDIA could not be called.' : 'This video could not be prepared for upload to NVIDIA.';
    return { execution_status: 'FAILED', finding };
  } finally {
    if (upload) await fs.rm(upload.path, { force: true }).catch(() => {});
  }
}
