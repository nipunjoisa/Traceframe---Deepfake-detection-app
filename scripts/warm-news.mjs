// `npm run warm-news`: fills the on-disk news cache with REAL provider answers for the demo queries.
// Sequential, spaced by the provider queue (6 s), resumable (entries still fresh are skipped), tries both providers,
// never fabricates or hand-writes an entry. `--fresh` re-fetches everything.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { createNewsService, failureMessage } from '../server/src/news.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(root, 'server', '.env') });

const DEFAULT = ['Football Manchester United', 'Nancy Reagan', 'Taylor Swift', 'OpenAI', 'Champions League', 'Manchester United', 'deepfake', 'climate summit', 'xqzvbn qrtplw zzkjhd'];
const args = process.argv.slice(2);
const fresh = args.includes('--fresh');
const queries = args.filter((a) => !a.startsWith('--'));
const list = queries.length ? queries : DEFAULT;

const svc = createNewsService();
console.log(`Providers: ${svc.providers.join(', ')} | spacing ${svc.config.minSpacingMs / 1000}s | cache ${path.relative(root, svc.config.cacheDir)}\n`);
const rows = [];
for (const query of list) {
  const started = Date.now();
  const r = await svc.search(query, { fresh });
  const outcome = r.status === 'ok' ? 'ok' : r.status === 'empty' ? 'empty' : 'FAILED';
  rows.push({ query, outcome, provider: r.provider_label ?? '-', articles: r.articles.length, from: r.source ?? '-', seconds: ((Date.now() - started) / 1000).toFixed(1), note: r.status === 'failed' ? failureMessage(r.tried) : r.source === 'stale-cache' ? `stale, ${r.age_days} d old` : '' });
  const row = rows.at(-1);
  console.log(`${row.query.padEnd(30)} ${row.outcome.padEnd(7)} ${String(row.provider).padEnd(12)} ${String(row.articles).padStart(3)} articles  ${String(row.from).padEnd(12)} ${row.seconds}s  ${row.note}`);
}
const bad = rows.filter((r) => r.outcome === 'FAILED').length;
console.log(`\n${rows.filter((r) => r.outcome === 'ok').length} ok, ${rows.filter((r) => r.outcome === 'empty').length} empty (a real "no matching articles"), ${bad} failed.`);
process.exitCode = bad ? 1 : 0;
