// Runs every clip in demo-clips/ through the real API and prints/saves each engine's finding.
// Usage: node scripts/analyse-clips.mjs [--out docs/some-file.json]   (needs `npm run demo` running)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const api = process.env.API_URL || 'http://localhost:8000';
const outIndex = process.argv.indexOf('--out');
const out = outIndex > 0 ? process.argv[outIndex + 1] : null;
const clipsDir = path.join(root, 'demo-clips');
const results = {};

for (const name of fs.readdirSync(clipsDir).filter((f) => /\.(mp4|webm|mov|mkv|avi)$/i.test(f)).sort()) {
  const body = new FormData();
  body.append('file', new Blob([fs.readFileSync(path.join(clipsDir, name))]), name);
  body.append('query', '');
  const job = await (await fetch(`${api}/api/v1/analyses`, { method: 'POST', body })).json();
  let status;
  const started = Date.now();
  do {
    await new Promise((r) => setTimeout(r, 1000));
    status = await (await fetch(`${api}/api/v1/analyses/${job.id}`)).json();
  } while (!['COMPLETED', 'FAILED'].includes(status.status) && Date.now() - started < 10 * 60 * 1000);
  if (status.status !== 'COMPLETED') {
    results[name] = { error: status.error || status.status };
    console.log(`${name}: ${status.status} ${status.error ?? ''}`);
    continue;
  }
  const report = await (await fetch(`${api}/api/v1/analyses/${job.id}/results`)).json();
  results[name] = { analysis_id: job.id, seconds: (Date.now() - started) / 1000, summary: report.summary, open_set: report.open_set, findings: report.findings };
  console.log(`\n=== ${name} (${results[name].seconds.toFixed(1)} s): ${report.summary.line}`);
  for (const f of report.findings) console.log(`  ${f.engine_id.padEnd(30)} ${String(f.status).padEnd(13)} raw=${f.raw_score ?? '-'}  ${f.notes.slice(0, 110)}`);
}
if (out) fs.writeFileSync(path.resolve(root, out), JSON.stringify(results, null, 2));
