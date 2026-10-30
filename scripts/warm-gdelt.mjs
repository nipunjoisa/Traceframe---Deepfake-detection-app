// Pre-warms the on-disk GDELT cache with real results for demo queries, politely (GDELT allows about one
// request per 5 s and 429s a throttled IP). Cached entries are genuine GDELT responses with their original
// retrieval time; nothing is fabricated. Usage: node scripts/warm-gdelt.mjs ["query" ...]
// Gives up after 3 consecutive 429s: GDELT then needs time before it answers this IP again.
import { searchGdelt } from '../server/src/gdelt.js';

// Rich coverage first, then one that genuinely matches nothing (an empty answer is a real answer).
const DEFAULT = ['Manchester United', 'Champions League', 'Taylor Swift', 'OpenAI', 'deepfake', 'Nancy Reagan', 'climate summit', 'xqzvbn qrtplw zzkjhd'];
const queries = process.argv.length > 2 ? process.argv.slice(2) : DEFAULT;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let blocked = 0;
const report = [];
for (const query of queries) {
  const r = await searchGdelt(query, { retryDelayMs: 12000 });
  const state = r.source ? `${r.source}, ${r.articles.length} articles` : `FAILED: ${r.error}`;
  console.log(`${query.padEnd(26)} ${state}`);
  report.push({ query, source: r.source, articles: r.articles.length, error: r.error });
  blocked = r.rate_limited && !r.source ? blocked + 1 : 0;
  if (blocked >= 3) { console.log('GDELT keeps answering 429; stopping. Try again later.'); break; }
  await sleep(10000);
}
process.exitCode = report.some((x) => x.source === 'live' || x.source === 'cache') ? 0 : 1;
