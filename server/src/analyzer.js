import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import axios from 'axios';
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
    const data = (await axios.post(url, (await fs.readFile(file)), { headers: { 'Content-Type': 'application/octet-stream' }, timeout: 180000 })).data;
    const calibrated = Boolean(data.calibrated), outcome = calibrated && ['DETECTED', 'NOT DETECTED', 'INCONCLUSIVE'].includes(data.outcome) ? data.outcome : 'INCONCLUSIVE';
    return result(name, domain, technique, { response: data, outcome, finding: String(data.finding || 'Model adapter returned a result.').slice(0, 400), raw_score: data.raw_score ?? data.score ?? null, evidence: data.evidence || [], engine_version: String(data.model_version || 'external'), calibration_status: calibrated ? 'CALIBRATED' : 'NOT_CALIBRATED', calibrated_confidence: calibrated ? data.calibrated_confidence : null });
  } catch (error) { return result(name, domain, technique, { execution_status: 'FAILED', finding: `Adapter failed: ${String(error.message).slice(0, 180)}` }); }
}

async function contextualSearch(query) {
  if (!query || query.trim().length < 4) return { status: 'NOT_REQUESTED', query: query || '', articles: [], claim_checks: [] };
  const articles = [], checks = [], errors = [];
  try { const { data } = await axios.get('https://api.gdeltproject.org/api/v2/doc/doc', { params: { query: query.slice(0, 150), mode: 'artlist', format: 'json', maxrecords: 6 }, timeout: 12000 }); for (const a of (data.articles || []).slice(0, 6)) articles.push({ title: a.title, url: a.url, source: a.domain, date: a.seendate }); } catch (e) { errors.push(`GDELT unavailable: ${e.message.slice(0, 120)}`); }
  if (env.GOOGLE_FACTCHECK_API_KEY) try { const { data } = await axios.get('https://factchecktools.googleapis.com/v1alpha1/claims:search', { params: { query: query.slice(0, 150), key: env.GOOGLE_FACTCHECK_API_KEY, pageSize: 5 }, timeout: 12000 }); for (const c of (data.claims || []).slice(0, 5)) checks.push({ text: c.text, claimant: c.claimant, reviews: c.claimReview || [] }); } catch (e) { errors.push(`Fact Check API unavailable: ${e.message.slice(0, 120)}`); }
  return { status: articles.length || checks.length ? 'RETRIEVED' : 'NO_RESULTS', query, articles, claim_checks: checks, errors, adjudication: 'NOT_ASSESSED' };
}

// Streams the file through SHA-256 so large uploads are not held in memory.
export async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

// `ingestion` carries the hash computed at upload time, before any processing.
export async function analyze(file, query = '', ingestion = {}) {
  const hash = ingestion.sha256 ?? await sha256File(file);
  const hashStage = ingestion.sha256 ? 'INGESTION' : 'BEFORE_PROBE';
  const metadata = await probe(file);
  const engines = [videoDiagnostics(metadata), await audioDiagnostics(file, metadata), result('c2pa', 'provenance', 'signed_credentials', { execution_status: 'UNAVAILABLE', finding: 'Optional C2PA verification is not installed in this Node worker.', limitations: ['No manifest is not evidence of manipulation.'] }), await remoteAdapter('LAYER1_API_URL', 'layer1_clip', 'visual', 'unified_synthetic_detection', file), await remoteAdapter('DEEPFAKEBENCH_API_URL', 'deepfakebench', 'face', 'face_manipulation', file)];
  for (const [key, name, domain, tech] of [['AASIST_API_URL', 'aasist', 'audio', 'synthetic_speech'], ['WHISPER_API_URL', 'whisper', 'transcription', 'speech_transcription'], ['SYNCNET_API_URL', 'syncnet', 'cross_modal', 'av_synchrony']]) engines.push(metadata.has_audio ? await remoteAdapter(key, name, domain, tech, file) : result(name, domain, tech, { execution_status: 'SKIPPED', finding: 'No audio stream' }));
  return { schema_version: '2.0', analyzed_at: new Date().toISOString(), file_sha256: hash, hash_stage: hashStage, hashed_at: ingestion.hashedAt ?? null, metadata, engines, context: await contextualSearch(query), overall_verdict: null, disclaimer: 'No fused verdict. NOT DETECTED does not prove authentic. Unavailable engines have not run.' };
}

export { allowed };
