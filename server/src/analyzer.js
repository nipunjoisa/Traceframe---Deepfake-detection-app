import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import axios from 'axios';
import os from 'node:os';
import path from 'node:path';
import { createNewsService, failureMessage, PROVIDER_LABELS } from './news.js';
import { ENGINE_REGISTRY } from './registry.js';
import { runContextTier } from './context-tier.js';
import { analyseLayer1, layer1Configured } from './layer1.js';
import { analyseNvidiaSvd } from './nvidia-svd.js';
import { searchFactChecks } from './fact-check.js';
import { createGeminiSession, geminiEngine, geminiSemantic } from './gemini.js';
const exec = promisify(execFile);

const env = process.env;
const allowed = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi']);
const result = (engine_id, domain, technique, extras = {}) => ({ engine_id, engine_version: '2.0.0', domain, technique, execution_status: 'COMPLETED', outcome: 'INCONCLUSIVE', finding: '', raw_score: null, calibrated_confidence: null, calibration_status: 'NOT_CALIBRATED', evidence: [], limitations: [], ...extras });

// Plain-language reason a file could not be analysed. Never includes a path, a command line or raw tool output.
// `head` is the first bytes of the file: random data and a cut-short MP4 give the same tool message, but only the
// latter starts with a real container signature.
export function describeUnreadable({ size = null, stderr = '', head = null } = {}) {
  const text = String(stderr);
  if (size === 0) return 'This file is empty (0 bytes), so there is nothing to analyse.';
  const looksLikeContainer = head ? /ftyp|RIFF|\x1a\x45\xdf\xa3/.test(Buffer.from(head).toString('latin1')) : true;
  if (/moov atom not found/i.test(text) && looksLikeContainer) return 'This video looks cut short (its index is missing), for example from an interrupted upload or download. Try the original file.';
  if (/invalid data found|moov atom not found/i.test(text)) return 'This file does not look like a video. It may be corrupt, cut short, or another kind of file renamed to a video extension.';
  return 'This file could not be read as a video. It may be corrupt or in an unsupported format.';
}

export async function probe(file) {
  let stdout;
  const size = (await fs.stat(file).catch(() => null))?.size ?? null;
  const head = await fs.open(file, 'r').then(async (h) => { const b = Buffer.alloc(16); await h.read(b, 0, 16, 0); await h.close(); return b; }).catch(() => null);
  try {
    ({ stdout } = await exec('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file]));
  } catch (error) {
    throw new Error(describeUnreadable({ size, stderr: error.stderr, head }));
  }
  const data = JSON.parse(stdout), streams = data.streams || [], video = streams.find(s => s.codec_type === 'video'), audio = streams.find(s => s.codec_type === 'audio');
  if (!video) throw new Error(audio ? 'This file has no video track (audio only). TraceFrame analyses video clips; upload a video.' : 'No video stream was found in this file. TraceFrame analyses video clips.');
  const [n, d] = String(video.avg_frame_rate || '0/0').split('/').map(Number);
  const stat = await fs.stat(file);
  return { duration_seconds: Number(Number(data.format?.duration || video.duration || 0).toFixed(2)), width: video.width, height: video.height, fps: d ? Number((n / d).toFixed(3)) : 0, video_codec: video.codec_name, audio_codec: audio?.codec_name || null, has_audio: Boolean(audio), container: data.format?.format_name, size_bytes: stat.size, metadata_tags: data.format?.tags || {}, frame_count: Number(video.nb_frames || 0) };
}

async function audioDiagnostics(file, meta) {
  if (!meta.has_audio) return result('audio_diagnostics', 'audio', 'audio_presence', { execution_status: 'SKIPPED', finding: 'No audio stream. Speech-based engines are structurally inapplicable.' });
  return result('audio_diagnostics', 'audio', 'signal_quality', { finding: 'Audio stream detected. Signal-quality metrics require the optional media-processing worker.', limitations: ['No synthetic-speech classification is performed by this diagnostic.'] });
}

function videoDiagnostics(meta) {
  return result('video_diagnostics', 'media', 'quality_integrity', { finding: 'Container and stream characteristics measured; these measurements do not establish authenticity.', evidence: [{ metric: 'sampled_frames', value: Math.min(meta.frame_count || 0, 16) }, { metric: 'duration_seconds', value: meta.duration_seconds }, { metric: 'resolution', value: `${meta.width}x${meta.height}` }], limitations: ['Compression, camera movement, and scene content can explain technical values.'] });
}

function unavailable(key, name, domain, technique) { return result(name, domain, technique, { execution_status: 'UNAVAILABLE', finding: 'No local model inference service configured.', limitations: [`Set ${key} to a trusted model adapter HTTP endpoint. No deepfake verdict is inferred.`] }); }

export async function remoteAdapter(key, name, domain, technique, file, timeoutMs = 180000) {
  const url = String(env[key] || '').trim(); if (!url) return unavailable(key, name, domain, technique);
  try {
    // Stream the upload instead of buffering it, so concurrent engines do not each hold a copy in memory.
    const { size } = await fs.stat(file);
    const headers = { 'Content-Type': 'application/octet-stream', 'Content-Length': size };
    const data = (await axios.post(url, createReadStream(file), { headers, timeout: timeoutMs, maxBodyLength: Infinity })).data;
    const calibrated = Boolean(data.calibrated), outcome = calibrated && ['DETECTED', 'NOT DETECTED', 'INCONCLUSIVE'].includes(data.outcome) ? data.outcome : 'INCONCLUSIVE';
    return result(name, domain, technique, { response: data, outcome, finding: String(data.finding || 'Model adapter returned a result.').slice(0, 400), raw_score: data.raw_score ?? data.score ?? null, evidence: data.evidence || [], engine_version: String(data.model_version || 'external'), calibration_status: calibrated ? 'CALIBRATED' : 'NOT_CALIBRATED', calibrated_confidence: calibrated ? data.calibrated_confidence : null });
  } catch (error) { return result(name, domain, technique, { execution_status: 'FAILED', finding: `Adapter failed: ${String(error.message).slice(0, 180)}` }); }
}

// One shared news service: providers, queues, cooldowns and cache live for the life of the process.
export const newsService = createNewsService();

const NOT_REQUESTED = (query) => ({ status: 'NOT_REQUESTED', query: query || '', articles: [], claim_checks: [], fact_check: null });

// Maps a news result (or null while still running) onto the report's `context` object.
export function contextFromNews(base, result, job) {
  const common = { ...base, job_id: job.id, tried: job.tried, providers: newsService.providers.map((p) => PROVIDER_LABELS[p] ?? p) };
  if (!result) return { ...common, status: 'PENDING', articles: [], news_source: null, news_retrieved_at: null, rate_limited: false };
  const rateLimited = job.tried.some((t) => t.reason === 'rate_limited' || t.reason === 'cooling_down');
  const status = result.status === 'ok' ? 'RETRIEVED' : result.status === 'empty' ? 'NO_RESULTS' : 'FAILED';
  return {
    ...common,
    status,
    articles: result.articles,
    news_source: result.source,
    news_retrieved_at: result.fetched_at,
    provider: result.provider,
    provider_label: result.provider_label,
    age_days: result.age_days,
    retry_after_s: result.retry_after_s,
    rate_limited: rateLimited && result.status === 'failed',
    errors: [...(base.errors ?? []), ...(result.status === 'failed' ? [result.message ?? failureMessage(job.tried)] : [])],
  };
}

async function contextualSearch(query, { waitMs = Number(env.NEWS_ANALYSIS_WAIT_MS || 4000) } = {}) {
  if (!query || query.trim().length < 4) return NOT_REQUESTED(query);
  const fact = await searchFactChecks(query);
  // The search runs through the queue in the background. A cached or fast answer lands in the report; a slow one
  // leaves the report PENDING with a job id, the panel polls it, and the final result is written back (see index.js).
  const job = newsService.startSearch(query);
  const settled = await Promise.race([job.done, new Promise((resolve) => setTimeout(() => resolve(null), waitMs))]);
  return contextFromNews({ query, claim_checks: fact.checks, fact_check: { status: fact.status, message: fact.message }, errors: [] }, settled, job);
}

// Layer 1: warm service first, one-shot subprocess if the service is unreachable. Any failure
// (timeout, schema reject, both routes down) is reported as a FAILED run, which normalizes to INCONCLUSIVE.
async function layer1Engine(file) {
  const name = 'layer1_clip', domain = 'visual', technique = 'unified_synthetic_detection';
  if (!(await layer1Configured())) return unavailable('LAYER1_API_URL', name, domain, technique);
  try {
    const { response, via } = await analyseLayer1(file, { timeoutMs: engineTimeoutMs(name) - 5000 });
    return result(name, domain, technique, { response, outcome: response.outcome, finding: response.finding, raw_score: response.raw_score, evidence: response.evidence, engine_version: response.model_version, calibration_status: 'NOT_CALIBRATED', via });
  } catch (error) {
    return result(name, domain, technique, { execution_status: 'FAILED', finding: String(error.message).slice(0, 220) });
  }
}

// Streams the file through SHA-256 so large uploads are not held in memory.
export async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Runs every engine task concurrently with a per-engine timeout. A task that
// throws or times out becomes a FAILED result; it never fails the whole job.
// Per-engine timeout: <ENGINE>_TIMEOUT_MS (e.g. AASIST_TIMEOUT_MS) if set, else the
// engine's registry default, else ENGINE_TIMEOUT_MS, else 120 s.
export function engineTimeoutMs(name, environment = env) {
  const entry = ENGINE_REGISTRY[name];
  const ownName = entry?.timeout_env ?? entry?.env?.replace(/_API_URL$/, '_TIMEOUT_MS');
  const own = ownName ? Number(environment[ownName]) : NaN;
  if (Number.isFinite(own) && own > 0) return own;
  if (entry?.timeout_ms) return entry.timeout_ms;
  const global = Number(environment.ENGINE_TIMEOUT_MS);
  return Number.isFinite(global) && global > 0 ? global : 120000;
}

// Copies the first `seconds` of the media (all streams, no re-encode) for the
// audio engines, so long videos are not sent to them in full.
async function truncateMedia(file, seconds) {
  const out = path.join(os.tmpdir(), `traceframe-${crypto.randomUUID()}.mkv`);
  await exec('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-i', file, '-t', String(seconds), '-map', '0:v?', '-map', '0:a?', '-c', 'copy', out]);
  return out;
}

// Pipeline state of an engine once it has settled, from its real execution status.
export const PROGRESS_STATE = { COMPLETED: 'done', UNAVAILABLE: 'unavailable', SKIPPED: 'skipped', NOT_REQUESTED: 'skipped', FAILED: 'failed' };

export async function runEngines(tasks, defaultTimeoutMs = 120000, onProgress = () => {}) {
  const durations = [];
  const settled = await Promise.allSettled(
    tasks.map(async (task, i) => {
      const started = Date.now();
      onProgress(task.name, 'running');
      try {
        const value = await withTimeout(Promise.resolve().then(task.run), task.timeoutMs ?? defaultTimeoutMs, task.name);
        onProgress(task.name, PROGRESS_STATE[value?.execution_status] ?? 'done');
        return value;
      } catch (error) {
        onProgress(task.name, 'failed');
        throw error;
      } finally {
        durations[i] = Date.now() - started;
      }
    }),
  );
  // Wall-clock time per engine (upload to the engine included), recorded on every result.
  return settled.map((outcome, i) => {
    if (outcome.status === 'fulfilled') return { ...outcome.value, duration_ms: durations[i] };
    const { name, domain, technique } = tasks[i];
    const reason = String(outcome.reason?.message ?? outcome.reason).slice(0, 180);
    return { ...result(name, domain, technique, { execution_status: 'FAILED', finding: `Engine failed: ${reason}` }), duration_ms: durations[i] };
  });
}

// Stages shown in the UI's live pipeline, in display order.
export const PIPELINE_STAGES = [
  { key: 'probe', label: 'Media probe (FFprobe)' },
  ...['layer1_clip', 'aigvdet', 'nvidia_svd', 'gemini_face', 'gemini_scene', 'deepfakebench', 'deepfakebench_effnb4', 'deepfakebench_ucf', 'deepfakebench_spsl', 'aasist', 'syncnet']
    .filter((key) => !ENGINE_REGISTRY[key].under_development)
    .map((key) => ({
    key,
    label: ENGINE_REGISTRY[key].label,
    engine_id: ENGINE_REGISTRY[key].engine_id,
  })),
  { key: 'context', label: 'News search (GDELT)' },
  { key: 'semantic', label: 'Video description (Gemini)' },
];

// `ingestion` carries the hash computed at upload time, before any processing.
// `nvidiaRequested` / `geminiRequested` are the per-upload opt-ins; anything but true sends nothing to NVIDIA / Google.
export async function analyze(file, query = '', ingestion = {}, { onProgress = () => {}, nvidiaRequested = false, geminiRequested = false, gemini: makeGemini = createGeminiSession } = {}) {
  // Filled in the moment an upload starts, so the record holds even if the engine task later fails or times out.
  const nvidiaUpload = { requested: nvidiaRequested === true, sent: false, sent_at: null, grpc_statuses: [] };
  const hash = ingestion.sha256 ?? await sha256File(file);
  const hashStage = ingestion.sha256 ? 'INGESTION' : 'BEFORE_PROBE';
  onProgress('probe', 'running');
  const metadata = await probe(file);
  onProgress('probe', 'done');

  // Audio engines analyse at most AUDIO_MAX_SECONDS of a long video, and say so.
  const audioMaxSeconds = Number(env.AUDIO_MAX_SECONDS || 120);
  let audioFile = file;
  let audioWindow = null;
  let truncationError = null;
  if (metadata.has_audio && metadata.duration_seconds > audioMaxSeconds) {
    audioWindow = { analysed_first_seconds: audioMaxSeconds, media_duration_seconds: metadata.duration_seconds };
    try {
      audioFile = await truncateMedia(file, audioMaxSeconds);
    } catch (error) {
      truncationError = `Could not truncate media to ${audioMaxSeconds} s: ${String(error.message).slice(0, 120)}`;
    }
  }

  // One Gemini upload per analysis, shared by its two engine rows and the video description. Nothing is sent unless ticked.
  const gemini = makeGemini(file, { metadata, requested: geminiRequested === true, timeoutMs: engineTimeoutMs('gemini_face') - 5000 });

  const audioEngine = (key, name, domain, technique) => ({
    name, domain, technique,
    timeoutMs: engineTimeoutMs(name),
    run: async () => {
      if (!metadata.has_audio) return result(name, domain, technique, { execution_status: 'SKIPPED', finding: 'No audio stream' });
      if (truncationError) return result(name, domain, technique, { execution_status: 'FAILED', finding: truncationError, ...audioWindow });
      const raw = await remoteAdapter(key, name, domain, technique, audioFile, engineTimeoutMs(name));
      return audioWindow ? { ...raw, ...audioWindow } : raw;
    },
  });

  const tasks = [
    { name: 'video_diagnostics', domain: 'media', technique: 'quality_integrity', run: () => videoDiagnostics(metadata) },
    { name: 'audio_diagnostics', domain: 'audio', technique: 'signal_quality', run: () => audioDiagnostics(file, metadata) },
    {
      name: 'layer1_clip', domain: 'visual', technique: 'unified_synthetic_detection',
      timeoutMs: engineTimeoutMs('layer1_clip'),
      run: () => layer1Engine(file),
    },
    // Full-scene generated-video detector: whole frame and motion.
    {
      name: 'aigvdet', domain: 'fullscene', technique: 'generated_video',
      timeoutMs: engineTimeoutMs('aigvdet'),
      run: () => remoteAdapter('AIGVDET_API_URL', 'aigvdet', 'fullscene', 'generated_video', file, engineTimeoutMs('aigvdet')),
    },
    // Hosted by NVIDIA: runs only with NVIDIA_API_KEY set AND the box ticked for this upload; otherwise nothing leaves this computer.
    {
      name: 'nvidia_svd', domain: 'fullscene', technique: 'generated_video',
      timeoutMs: engineTimeoutMs('nvidia_svd'),
      run: async () => result('nvidia_svd', 'fullscene', 'generated_video', await analyseNvidiaSvd(file, {
        metadata,
        timeoutMs: engineTimeoutMs('nvidia_svd') - 5000,
        requested: nvidiaUpload.requested,
        onSend: () => { nvidiaUpload.sent = true; nvidiaUpload.sent_at ??= new Date().toISOString(); },
        onStatus: (status) => { nvidiaUpload.grpc_statuses.push(status); },
      })),
    },
    // Google Gemini, hosted: one visual call answers both rows; it is never told another engine's result.
    { name: 'gemini_face', domain: 'face', technique: 'semantic', timeoutMs: engineTimeoutMs('gemini_face'), run: async () => result('gemini_face', 'face', 'semantic', await geminiEngine(gemini, 'face')) },
    { name: 'gemini_scene', domain: 'fullscene', technique: 'semantic', timeoutMs: engineTimeoutMs('gemini_scene'), run: async () => result('gemini_scene', 'fullscene', 'semantic', await geminiEngine(gemini, 'scene')) },
    {
      name: 'deepfakebench', domain: 'face', technique: 'face_manipulation',
      timeoutMs: engineTimeoutMs('deepfakebench'),
      run: () => remoteAdapter('DEEPFAKEBENCH_API_URL', 'deepfakebench', 'face', 'face_manipulation', file, engineTimeoutMs('deepfakebench')),
    },
    // Further DeepfakeBench detectors: each its own engine, run concurrently, never combined.
    ...[
      ['deepfakebench_effnb4', 'DEEPFAKEBENCH_EFFNB4_API_URL'],
      ['deepfakebench_ucf', 'DEEPFAKEBENCH_UCF_API_URL'],
      ['deepfakebench_spsl', 'DEEPFAKEBENCH_SPSL_API_URL'],
    ].map(([name, urlKey]) => ({
      name, domain: 'face', technique: 'face_manipulation',
      timeoutMs: engineTimeoutMs(name),
      run: () => remoteAdapter(urlKey, name, 'face', 'face_manipulation', file, engineTimeoutMs(name)),
    })),
    audioEngine('AASIST_API_URL', 'aasist', 'audio', 'synthetic_speech'),
    audioEngine('SYNCNET_API_URL', 'syncnet', 'cross_modal', 'av_synchrony'),
  ].filter((task) => !ENGINE_REGISTRY[task.name]?.under_development);

  let engines, context, semantic;
  // Context, not engines: neither feeds any verdict, and neither sees the other's output.
  const describe = async () => {
    const wanted = gemini.blocker() === null;
    onProgress('semantic', wanted ? 'running' : 'skipped');
    const out = await geminiSemantic(gemini);
    if (wanted) onProgress('semantic', out.status === 'ok' ? 'done' : 'failed');
    return out;
  };
  try {
    const news = async () => {
      const wanted = query && query.trim().length >= 4;
      onProgress('context', wanted ? 'running' : 'skipped');
      const found = await contextualSearch(query);
      if (wanted) onProgress('context', 'done');
      return found;
    };
    [engines, context, semantic] = await Promise.all([runEngines(tasks, engineTimeoutMs('default'), onProgress), news(), describe()]);
  } finally {
    if (audioFile !== file) await fs.rm(audioFile, { force: true });
    await gemini.cleanup().catch(() => {});
  }
  // Optional context tier (default off): context only, never an engine finding.
  const context_tier = await runContextTier();
  return {
    schema_version: '2.0',
    analyzed_at: new Date().toISOString(),
    file_sha256: hash,
    hash_stage: hashStage,
    hashed_at: ingestion.hashedAt ?? null,
    metadata,
    engines,
    context,
    nvidia_upload: nvidiaUpload,
    gemini_upload: { ...gemini.record },
    semantic,
    ...(context_tier ? { context_tier } : {}),
  };
}

export { allowed };
