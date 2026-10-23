// Saves a snapshot of a REAL completed analysis as the UI's "Recorded sample".
// Usage: node scripts/record-sample.mjs <analysisId> "<clip description>" [output.json]
// Everything in the snapshot comes from the live API for that analysis:
// job progress, normalized report, frame list + JPEG thumbnails, waveform.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [id, clip = 'unknown clip', outName = 'recorded-sample.json'] = process.argv.slice(2);
if (!id) {
  console.error('Usage: node scripts/record-sample.mjs <analysisId> "<clip description>"');
  process.exit(1);
}
const api = process.env.API_URL || 'http://localhost:8000';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'client', 'src', 'samples', path.basename(outName));

async function get(route) {
  const response = await fetch(`${api}${route}`);
  if (!response.ok) throw new Error(`${route}: HTTP ${response.status}`);
  return response;
}

const status = await (await get(`/api/v1/analyses/${id}`)).json();
if (status.status !== 'COMPLETED') throw new Error(`Analysis ${id} is ${status.status}, not COMPLETED`);
const report = await (await get(`/api/v1/analyses/${id}/results`)).json();
const frames = await (await get(`/api/v1/analyses/${id}/frames`)).json();
const waveform = await (await get(`/api/v1/analyses/${id}/waveform`)).json();
const thumbnails = {};
for (const frame of frames.frames) {
  const jpeg = Buffer.from(await (await get(`/api/v1/analyses/${id}/frames/${frame.index}.jpg`)).arrayBuffer());
  thumbnails[frame.index] = `data:image/jpeg;base64,${jpeg.toString('base64')}`;
}

const snapshot = {
  sample: {
    label: 'Recorded sample',
    analysis_id: id,
    clip,
    recorded_at: report.analyzed_at,
    note: 'Saved output of a real engine run, replayed without contacting the engines.',
  },
  progress: status.progress,
  report,
  frames,
  waveform,
  thumbnails,
};
await fs.mkdir(path.dirname(out), { recursive: true });
await fs.writeFile(out, `${JSON.stringify(snapshot, null, 1)}\n`);
const size = (await fs.stat(out)).size;
console.log(`Wrote ${path.relative(root, out)} (${(size / 1024).toFixed(0)} KB) from analysis ${id}`);
