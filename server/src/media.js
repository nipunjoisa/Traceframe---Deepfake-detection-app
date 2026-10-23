// Media helpers for the UI: frame thumbnails and an audio waveform, both
// computed with FFmpeg from the stored upload. These are visual aids derived
// from the real file; they are not forensic signals.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const CACHE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'cache', 'media');
const EVEN_FRAMES = 8;
const MAX_FRAMES = 32;
const WAVEFORM_BUCKETS = 480;
const WAVEFORM_MAX_SECONDS = 600;

// Frame times: DeepfakeBench's own sampled frames (with their scores) when it
// ran, otherwise evenly spaced frames with no score.
export function frameTimes(stored) {
  const dfb = (stored.engines ?? []).find((e) => e.engine_id === 'deepfakebench');
  const scored = Array.isArray(dfb?.response?.frames) ? dfb.response.frames : [];
  if (scored.length) {
    return {
      source: 'deepfakebench',
      frames: scored.slice(0, MAX_FRAMES).map((f, index) => ({
        index,
        time_s: Number(f.time_s) || 0,
        fake_probability: Number.isFinite(Number(f.fake_probability)) ? Number(f.fake_probability) : null,
      })),
    };
  }
  const duration = Number(stored.metadata?.duration_seconds) || 0;
  return {
    source: 'even',
    frames: Array.from({ length: EVEN_FRAMES }, (_, index) => ({
      index,
      time_s: Number((((index + 0.5) * duration) / EVEN_FRAMES).toFixed(2)),
      fake_probability: null,
    })),
  };
}

export async function frameJpeg(analysisId, sourcePath, timeS, index) {
  const file = path.join(CACHE_DIR, analysisId, `frame-${index}.jpg`);
  try {
    return await fs.readFile(file);
  } catch {}
  await fs.mkdir(path.dirname(file), { recursive: true });
  // Seeking to the very last frame can yield no image, so step back slightly if needed.
  for (const t of [timeS, timeS - 0.25, timeS - 1].map((v) => Math.max(0, v))) {
    try {
      await exec('ffmpeg', [
        '-nostdin', '-v', 'error', '-y', '-ss', String(t), '-i', sourcePath,
        '-frames:v', '1', '-vf', 'scale=264:-2', '-q:v', '5', file,
      ]);
      return await fs.readFile(file);
    } catch {}
  }
  throw new Error(`No frame could be extracted near ${timeS} s`);
}

// Max absolute amplitude per bucket, normalized to the loudest bucket.
export function computePeaks(samples, buckets = WAVEFORM_BUCKETS) {
  if (!samples.length) return [];
  const size = Math.max(1, Math.floor(samples.length / buckets));
  const peaks = [];
  for (let start = 0; start + size <= samples.length && peaks.length < buckets; start += size) {
    let max = 0;
    for (let i = start; i < start + size; i++) max = Math.max(max, Math.abs(samples[i]));
    peaks.push(max);
  }
  const loudest = Math.max(...peaks) || 1;
  return peaks.map((p) => Number((p / loudest).toFixed(3)));
}

function decodeAudio(sourcePath, sampleRate) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const child = spawn('ffmpeg', [
      '-nostdin', '-v', 'error', '-i', sourcePath, '-t', String(WAVEFORM_MAX_SECONDS),
      '-vn', '-ac', '1', '-ar', String(sampleRate), '-f', 'f32le', 'pipe:1',
    ]);
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg exited with ${code}`));
      const buffer = Buffer.concat(chunks);
      resolve(new Float32Array(buffer.buffer, buffer.byteOffset, Math.floor(buffer.length / 4)));
    });
  });
}

export async function waveform(analysisId, sourcePath, metadata) {
  if (!metadata?.has_audio) return { has_audio: false, peaks: [], duration_s: metadata?.duration_seconds ?? null };
  const file = path.join(CACHE_DIR, analysisId, 'waveform.json');
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {}
  const sampleRate = 8000;
  const samples = await decodeAudio(sourcePath, sampleRate);
  const result = {
    has_audio: true,
    source: 'ffmpeg',
    duration_s: Number((samples.length / sampleRate).toFixed(2)),
    peaks: computePeaks(samples),
  };
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(result));
  return result;
}
