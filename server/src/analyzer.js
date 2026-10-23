import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import axios from 'axios';
import { searchGdelt } from './gdelt.js';
const exec = promisify(execFile);

const env = process.env;
const allowed = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi']);
const result = (engine_id, domain, technique, extras = {}) => ({ engine_id, engine_version: '2.0.0', domain, technique, execution_status: 'COMPLETED', outcome: 'INCONCLUSIVE', finding: '', raw_score: null, calibrated_confidence: null, calibration_status: 'NOT_CALIBRATED', evidence: [], limitations: [], ...extras });

export async function probe(file) {
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file]);
  const data = JSON.parse(stdout), streams = data.streams || [], video = streams.find(s => s.codec_type === 'video'), audio = streams.find(s => s.codec_type === 'audio');
  if (!video) throw new Error('No video stream detected');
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

export async function remoteAdapter(key, name, domain, technique, file) {
  const url = String(env[key] || '').trim(); if (!url) return unavailable(key, name, domain, technique);
  try {
    // Stream the upload instead of buffering it, so concurrent engines do not each hold a copy in memory.
    const { size } = await fs.stat(file);
    const headers = { 'Content-Type': 'application/octet-stream', 'Content-Length': size };
    const data = (await axios.post(url, createReadStream(file), { headers, timeout: 180000, maxBodyLength: Infinity })).data;
    const calibrated = Boolean(data.calibrated), outcome = calibrated && ['DETECTED', 'NOT DETECTED', 'INCONCLUSIVE'].includes(data.outcome) ? data.outcome : 'INCONCLUSIVE';
    return result(name, domain, technique, { response: data, outcome, finding: String(data.finding || 'Model adapter returned a result.').slice(0, 400), raw_score: data.raw_score ?? data.score ?? null, evidence: data.evidence || [], engine_version: String(data.model_version || 'external'), calibration_status: calibrated ? 'CALIBRATED' : 'NOT_CALIBRATED', calibrated_confidence: calibrated ? data.calibrated_confidence : null });
  } catch (error) { return result(name, domain, technique, { execution_status: 'FAILED', finding: `Adapter failed: ${String(error.message).slice(0, 180)}` }); }
}

async function contextualSearch(query) {
  if (!query || query.trim().length < 4) return { status: 'NOT_REQUESTED', query: query || '', articles: [], claim_checks: [] };
  const checks = [], errors = [];
  const gdelt = await searchGdelt(query);
  const articles = gdelt.articles;
  if (gdelt.error) errors.push(gdelt.error);
  if (env.GOOGLE_FACTCHECK_API_KEY) try { const { data } = await axios.get('https://factchecktools.googleapis.com/v1alpha1/claims:search', { params: { query: query.slice(0, 150), key: env.GOOGLE_FACTCHECK_API_KEY, pageSize: 5 }, timeout: 12000 }); for (const c of (data.claims || []).slice(0, 5)) checks.push({ text: c.text, claimant: c.claimant, reviews: c.claimReview || [] }); } catch (e) { errors.push(`Fact Check API unavailable: ${e.message.slice(0, 120)}`); }
  let status = articles.length || checks.length ? 'RETRIEVED' : 'NO_RESULTS';
  if (!articles.length && gdelt.rate_limited) status = 'RATE_LIMITED';
  return {
    status, query, articles, claim_checks: checks, errors,
    // Where the news results came from: live, cache or stale-cache, with their retrieval time.
    news_source: gdelt.source, news_retrieved_at: gdelt.retrieved_at, rate_limited: gdelt.rate_limited,
  };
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
export async function runEngines(tasks, timeoutMs = Number(env.ENGINE_TIMEOUT_MS || 120000)) {
  const settled = await Promise.allSettled(
    tasks.map((task) => withTimeout(Promise.resolve().then(task.run), timeoutMs, task.name)),
  );
  return settled.map((outcome, i) => {
    if (outcome.status === 'fulfilled') return outcome.value;
    const { name, domain, technique } = tasks[i];
    const reason = String(outcome.reason?.message ?? outcome.reason).slice(0, 180);
    return result(name, domain, technique, { execution_status: 'FAILED', finding: `Engine failed: ${reason}` });
  });
}

// `ingestion` carries the hash computed at upload time, before any processing.
export async function analyze(file, query = '', ingestion = {}) {
  const hash = ingestion.sha256 ?? await sha256File(file);
  const hashStage = ingestion.sha256 ? 'INGESTION' : 'BEFORE_PROBE';
  const metadata = await probe(file);

  const c2paPlaceholder = () => result('c2pa', 'provenance', 'signed_credentials', {
    execution_status: 'UNAVAILABLE',
    finding: 'Optional C2PA verification is not installed in this Node worker.',
    limitations: ['No manifest is not evidence of manipulation.'],
  });
  const audioEngine = (key, name, domain, technique) => ({
    name, domain, technique,
    run: () => metadata.has_audio
      ? remoteAdapter(key, name, domain, technique, file)
      : result(name, domain, technique, { execution_status: 'SKIPPED', finding: 'No audio stream' }),
  });

  const tasks = [
    { name: 'video_diagnostics', domain: 'media', technique: 'quality_integrity', run: () => videoDiagnostics(metadata) },
    { name: 'audio_diagnostics', domain: 'audio', technique: 'signal_quality', run: () => audioDiagnostics(file, metadata) },
    { name: 'c2pa', domain: 'provenance', technique: 'signed_credentials', run: c2paPlaceholder },
    {
      name: 'layer1_clip', domain: 'visual', technique: 'unified_synthetic_detection',
      run: () => remoteAdapter('LAYER1_API_URL', 'layer1_clip', 'visual', 'unified_synthetic_detection', file),
    },
    {
      name: 'deepfakebench', domain: 'face', technique: 'face_manipulation',
      run: () => remoteAdapter('DEEPFAKEBENCH_API_URL', 'deepfakebench', 'face', 'face_manipulation', file),
    },
    audioEngine('AASIST_API_URL', 'aasist', 'audio', 'synthetic_speech'),
    audioEngine('WHISPER_API_URL', 'whisper', 'transcription', 'speech_transcription'),
    audioEngine('SYNCNET_API_URL', 'syncnet', 'cross_modal', 'av_synchrony'),
  ];

  const [engines, context] = await Promise.all([runEngines(tasks), contextualSearch(query)]);
  return {
    schema_version: '2.0',
    analyzed_at: new Date().toISOString(),
    file_sha256: hash,
    hash_stage: hashStage,
    hashed_at: ingestion.hashedAt ?? null,
    metadata,
    engines,
    context,
  };
}

export { allowed };
