import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  ProviderQueue, TERMS_NOTE, cacheFileName, createNewsCache, createNewsService, failureMessage, gdeltProvider, googleNewsProvider,
  newsConfig, normalizeKey, parseGoogleRss, searchQuery,
} from '../src/news.js';

// ---------------------------------------------------------------- helpers
const clock = (start = Date.parse('2026-11-01T10:00:00Z')) => {
  const c = { t: start, now: () => c.t, sleep: async (ms) => { c.t += ms; } };
  return c;
};
const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'news-test-'));
const cfg = (over = {}) => ({ ...newsConfig({}), minSpacingMs: 6000, maxRetries: 2, cooldownMs: 60000, deadlineMs: 10 * 60 * 1000, ...over });
const reply = (status, data, headers = {}) => ({ get: async () => ({ status, data, headers }) });
const mockProvider = (name, answers) => {
  const state = { calls: 0 };
  return {
    name, state,
    async search() {
      const a = answers[Math.min(state.calls, answers.length - 1)];
      state.calls += 1;
      return { articles: [], provider: name, fetchedAt: new Date().toISOString(), ...a };
    },
  };
};
const ART = (title, provider = 'gdelt') => ({ title, url: `https://example.org/${encodeURIComponent(title)}`, source: 'example.org', date: '20261031T100000Z', provider });
const OK = (...titles) => ({ status: 'ok', articles: titles.map((t) => ART(t)) });
const EMPTY = { status: 'empty', articles: [] };
const FAIL = (failureReason, extra = {}) => ({ status: 'failed', failureReason, ...extra });

async function service(providers, { dir, over, c = clock() } = {}) {
  const cacheDir = dir ?? (await tmp());
  const config = cfg({ cacheDir, ...over });
  return { c, cacheDir, svc: createNewsService({ config, providers, now: c.now, sleep: c.sleep }) };
}

// ---------------------------------------------------------------- GDELT provider: every failure stays a failure
test('GDELT: HTTP 429 with a plain-text body is failed/rate_limited, never empty, and honours Retry-After', async () => {
  const p = gdeltProvider({ http: reply(429, 'Please limit requests to one every 5 seconds ...', { 'retry-after': '30' }), config: cfg() });
  const r = await p.search('deepfake');
  assert.equal(r.status, 'failed');
  assert.equal(r.failureReason, 'rate_limited');
  assert.equal(r.retryAfterMs, 30000);
  assert.deepEqual(r.articles, []);
});

test('GDELT: a plain-text rate-limit with HTTP 200 is failed, not "no articles" (the cache-poisoning case)', async () => {
  const limited = await gdeltProvider({ http: reply(200, 'Please limit requests to one every 5 seconds or contact ...'), config: cfg() }).search('x');
  assert.equal(limited.status, 'failed');
  assert.equal(limited.failureReason, 'rate_limited');
  const other = await gdeltProvider({ http: reply(200, 'Your query contained invalid characters.'), config: cfg() }).search('x');
  assert.equal(other.status, 'failed');
  assert.equal(other.failureReason, 'plain_text_reply');
});

test('GDELT: timeout and network errors are failed; malformed JSON is failed', async () => {
  const boom = (code, message) => ({ get: async () => { throw Object.assign(new Error(message), { code }); } });
  assert.equal((await gdeltProvider({ http: boom('ECONNABORTED', 'timeout of 20000ms exceeded'), config: cfg() }).search('x')).failureReason, 'timeout');
  assert.equal((await gdeltProvider({ http: boom('ECONNREFUSED', 'connect ECONNREFUSED'), config: cfg() }).search('x')).failureReason, 'network');
  assert.equal((await gdeltProvider({ http: reply(200, '{"articles": [{"title"'), config: cfg() }).search('x')).failureReason, 'malformed_json');
  assert.equal((await gdeltProvider({ http: reply(200, '{"articles": "nope"}'), config: cfg() }).search('x')).failureReason, 'malformed_json');
  assert.equal((await gdeltProvider({ http: reply(500, 'oops'), config: cfg() }).search('x')).failureReason, 'http_500');
});

test('GDELT: a valid zero-result reply is "empty"; real articles are "ok" with the provider named', async () => {
  const empty = await gdeltProvider({ http: reply(200, '{}'), config: cfg() }).search('xqzvbn');
  assert.equal(empty.status, 'empty');
  const emptyList = await gdeltProvider({ http: reply(200, '{"articles":[]}'), config: cfg() }).search('xqzvbn');
  assert.equal(emptyList.status, 'empty');
  const ok = await gdeltProvider({ http: reply(200, JSON.stringify({ articles: [{ title: 'A', url: 'https://a.example/1', domain: 'a.example', seendate: '20261031T010000Z' }] })), config: cfg() }).search('x');
  assert.equal(ok.status, 'ok');
  assert.deepEqual(ok.articles[0], { title: 'A', url: 'https://a.example/1', source: 'a.example', date: '20261031T010000Z', provider: 'gdelt' });
});

// ---------------------------------------------------------------- Google News RSS fallback
const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title><item><title>Chelsea 2-0 United: as it happened &amp; more - The Guardian</title><link>https://news.google.com/rss/articles/AAA?oc=5</link><pubDate>Sat, 31 Oct 2026 12:30:00 GMT</pubDate><description>&lt;ol&gt;ARTICLE TEXT MUST NOT BE KEPT&lt;/ol&gt;</description><source url="https://www.theguardian.com">The Guardian</source></item><item><title><![CDATA[Second headline - BBC]]></title><link>https://news.google.com/rss/articles/BBB</link><pubDate>Sun, 01 Nov 2026 08:00:00 GMT</pubDate><source url="https://www.bbc.com">BBC</source></item></channel></rss>`;

test('Google News RSS: parses title, link, source and date only; strips the " - Source" suffix; ignores the description', async () => {
  const items = parseGoogleRss(RSS);
  assert.equal(items.length, 2);
  assert.deepEqual(items[0], { title: 'Chelsea 2-0 United: as it happened & more', url: 'https://news.google.com/rss/articles/AAA?oc=5', source: 'The Guardian', date: '2026-10-31T12:30:00.000Z', provider: 'google_news_rss' });
  assert.equal(items[1].title, 'Second headline');
  assert.equal(JSON.stringify(items).includes('ARTICLE TEXT'), false);
  const r = await googleNewsProvider({ http: reply(200, RSS), config: cfg() }).search('manchester united');
  assert.equal(r.status, 'ok');
  assert.equal(r.provider, 'google_news_rss');
});

test('Google News RSS: valid feed with no items is empty; an HTML page, 429 and timeouts are failed', async () => {
  assert.equal((await googleNewsProvider({ http: reply(200, '<?xml version="1.0"?><rss version="2.0"><channel><title>x</title></channel></rss>'), config: cfg() }).search('x')).status, 'empty');
  assert.equal((await googleNewsProvider({ http: reply(200, '<html><body>Before you continue to Google</body></html>'), config: cfg() }).search('x')).failureReason, 'unexpected_reply');
  assert.equal((await googleNewsProvider({ http: reply(429, 'slow down'), config: cfg() }).search('x')).failureReason, 'rate_limited');
  const timeout = { get: async () => { throw Object.assign(new Error('timeout of 20000ms exceeded'), { code: 'ECONNABORTED' }); } };
  assert.equal((await googleNewsProvider({ http: timeout, config: cfg() }).search('x')).failureReason, 'timeout');
});

// ---------------------------------------------------------------- queue
test('queue: at most one request in flight and at least 6 s between request starts', async () => {
  const c = clock();
  const q = new ProviderQueue({ minSpacingMs: 6000, now: c.now, sleep: c.sleep });
  const starts = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const job = (name) => q.run(name, async () => { starts.push(c.t); inFlight += 1; maxInFlight = Math.max(maxInFlight, inFlight); await Promise.resolve(); inFlight -= 1; return name; });
  const results = await Promise.all([job('a'), job('b'), job('c')]);
  assert.deepEqual(results, ['a', 'b', 'c']);
  assert.equal(maxInFlight, 1);
  assert.deepEqual(starts.map((t) => t - starts[0]), [0, 6000, 12000]);
});

test('queue: identical in-flight queries share one upstream call (single flight)', async () => {
  const c = clock();
  const q = new ProviderQueue({ minSpacingMs: 6000, now: c.now, sleep: c.sleep });
  let calls = 0;
  const fn = async () => { calls += 1; return 'x'; };
  const all = await Promise.all([q.run('same', fn), q.run('same', fn), q.run('same', fn)]);
  assert.deepEqual(all, ['x', 'x', 'x']);
  assert.equal(calls, 1);
  assert.equal(q.upstreamCalls, 1);
});

test('queue: a delay (Retry-After or cooldown) pushes the next start out', async () => {
  const c = clock();
  const q = new ProviderQueue({ minSpacingMs: 6000, now: c.now, sleep: c.sleep });
  await q.run('a', async () => 1);
  q.delayNextStart(30000);
  const t0 = c.t;
  await q.run('b', async () => 2);
  assert.ok(c.t - t0 >= 30000);
});

// ---------------------------------------------------------------- service: order, fallback, retries, cache
test('fallback runs on FAILED, not on EMPTY', async () => {
  const empty = mockProvider('gdelt', [EMPTY]);
  const google = mockProvider('google_news_rss', [OK('X')]);
  const { svc } = await service([empty, google]);
  const r = await svc.search('nonsense words');
  assert.equal(r.status, 'empty');
  assert.equal(r.provider, 'gdelt');
  assert.equal(google.state.calls, 0, 'an empty answer is an answer: the fallback is not asked');

  const failing = mockProvider('gdelt', [FAIL('rate_limited')]);
  const google2 = mockProvider('google_news_rss', [{ status: 'ok', articles: [ART('Y', 'google_news_rss')] }]);
  const second = await service([failing, google2]);
  const r2 = await second.svc.search('deepfake');
  assert.equal(r2.status, 'ok');
  assert.equal(r2.provider, 'google_news_rss');
  assert.equal(r2.provider_label, 'Google News');
  assert.equal(r2.articles[0].provider_label, 'Google News');
  assert.deepEqual(r2.tried.map((t) => [t.provider, t.status]), [['gdelt', 'failed'], ['google_news_rss', 'ok']]);
});

test('a failed result is never cached; neither is a plain-text error; an answer is', async () => {
  const dir = await tmp();
  const bad = await service([mockProvider('gdelt', [FAIL('plain_text_reply')]), mockProvider('google_news_rss', [FAIL('timeout')])], { dir });
  const r = await bad.svc.search('deepfake');
  assert.equal(r.status, 'failed');
  assert.deepEqual(await fs.readdir(dir), []);
  const good = await service([mockProvider('gdelt', [OK('A')])], { dir });
  await good.svc.search('deepfake');
  assert.equal((await fs.readdir(dir)).length, 1);
});

test('retries are capped at 2 per search, with exponential backoff, and only for retryable failures', async () => {
  const gdelt = mockProvider('gdelt', [FAIL('timeout')]);
  const google = mockProvider('google_news_rss', [FAIL('rate_limited')]);
  const { svc, c } = await service([gdelt, google], { over: { cooldownMs: 0 } });
  const t0 = c.t;
  const r = await svc.search('anything');
  assert.equal(r.status, 'failed');
  assert.equal(gdelt.state.calls, 3, '1 try + 2 retries');
  assert.equal(google.state.calls, 3);
  assert.ok(c.t - t0 >= 6000 + 12000, 'backoff 6 s then 12 s');

  const plain = mockProvider('gdelt', [FAIL('plain_text_reply')]);
  const plain2 = mockProvider('google_news_rss', [FAIL('malformed_json')]);
  const again = await service([plain, plain2]);
  await again.svc.search('anything');
  assert.equal(plain.state.calls, 1, 'a plain-text or malformed reply will not change: no retry');
  assert.equal(plain2.state.calls, 1);
});

test('after a rate limit, GDELT cools down and the next search goes straight to the fallback', async () => {
  const gdelt = mockProvider('gdelt', [FAIL('rate_limited')]);
  const google = mockProvider('google_news_rss', [OK('A')]);
  const { svc } = await service([gdelt, google]);
  await svc.search('first query');
  assert.equal(gdelt.state.calls, 1);
  const second = await svc.search('second query');
  assert.equal(gdelt.state.calls, 1, 'not asked again while cooling down');
  assert.equal(second.provider, 'google_news_rss');
  assert.deepEqual(second.tried[0], { provider: 'gdelt', status: 'failed', reason: 'cooling_down', ms: 0 });
});

test('stale-while-error: both live sources fail, an old cache entry is served and labelled stale, never as live', async () => {
  const dir = await tmp();
  const c = clock();
  const cache = createNewsCache({ dir, now: c.now });
  await cache.write('Nancy Reagan', { status: 'ok', provider: 'gdelt', fetchedAt: new Date(c.t - 12 * 24 * 3600 * 1000).toISOString(), articles: [ART('Old story')] });
  const { svc } = await service([mockProvider('gdelt', [FAIL('rate_limited')]), mockProvider('google_news_rss', [FAIL('timeout')])], { dir, c });
  const r = await svc.search('nancy reagan');
  assert.equal(r.status, 'ok');
  assert.equal(r.source, 'stale-cache');
  assert.equal(r.age_days, 12);
  assert.equal(r.articles[0].title, 'Old story');
  assert.notEqual(r.source, 'live');
});

test('a fresh cache entry is served without any provider call; cache keys ignore case, spaces, quotes and punctuation', async () => {
  const dir = await tmp();
  const c = clock();
  await createNewsCache({ dir, now: c.now }).write('nancy reagan', { status: 'ok', provider: 'gdelt', fetchedAt: new Date(c.t - 3600 * 1000).toISOString(), articles: [ART('Cached')] });
  const gdelt = mockProvider('gdelt', [OK('LIVE')]);
  const { svc } = await service([gdelt], { dir, c });
  const r = await svc.search('  "Nancy   Reagan"!! ');
  assert.equal(r.source, 'cache');
  assert.equal(gdelt.state.calls, 0);
  assert.equal(normalizeKey('  "Nancy   Reagan"!! '), 'nancy reagan');
  assert.equal(cacheFileName('Nancy Reagan'), cacheFileName(' nancy  reagan.'));
});

test('an old GDELT-only cache entry (no provider field) is read as a real GDELT answer', async () => {
  const dir = await tmp();
  const c = clock();
  await fs.writeFile(path.join(dir, cacheFileName('Taylor Swift')), JSON.stringify({ query: 'Taylor Swift', retrieved_at: new Date(c.t - 1000).toISOString(), articles: [{ title: 'T', url: 'https://t.example/1', source: 't.example', date: '2026' }] }));
  const { svc } = await service([mockProvider('gdelt', [FAIL('timeout')])], { dir, c });
  const r = await svc.search('taylor swift');
  assert.equal(r.source, 'cache');
  assert.equal(r.provider, 'gdelt');
  assert.equal(r.articles[0].provider, 'gdelt');
});

test('concurrent identical searches make one upstream call', async () => {
  const gdelt = mockProvider('gdelt', [OK('A')]);
  const { svc } = await service([gdelt]);
  const [a, b, c3] = await Promise.all([svc.search('deepfake'), svc.search('Deepfake'), svc.search(' deepfake ')]);
  assert.equal(gdelt.state.calls, 1);
  assert.equal(a.status, 'ok');
  assert.deepEqual(a, b);
  assert.deepEqual(a, c3);
});

test('a job shows which provider is being tried and who has been tried; retry_after_s is set on failure', async () => {
  let release;
  const slow = { name: 'gdelt', async search() { await new Promise((r) => { release = r; }); return { status: 'failed', articles: [], provider: 'gdelt', fetchedAt: new Date().toISOString(), failureReason: 'timeout' }; } };
  const { svc } = await service([slow, mockProvider('google_news_rss', [FAIL('timeout')])], { over: { maxRetries: 0 } });
  const job = svc.startSearch('deepfake');
  for (let i = 0; i < 50 && !job.current; i += 1) await new Promise((r) => setTimeout(r, 5)); // the cache read comes first
  const view = svc.view(job);
  assert.equal(view.state, 'running');
  assert.equal(view.current_provider, 'GDELT');
  release();
  const result = await job.done;
  assert.equal(result.status, 'failed');
  assert.ok(result.retry_after_s >= 0);
  assert.equal(svc.view(job).state, 'done');
});

test('failure wording is plain: no status codes, no raw bodies, names the providers tried', () => {
  const msg = failureMessage([{ provider: 'gdelt', reason: 'rate_limited' }, { provider: 'google_news_rss', reason: 'timeout' }]);
  assert.equal(msg, 'News sources did not answer (rate-limited, timed out). Tried: GDELT, Google News.');
  assert.doesNotMatch(msg, /429|http|Please limit|kalev/i);
});

test('queries are sanitised for the provider but keep non-Latin scripts and hyphens; terms note names both providers', () => {
  assert.equal(searchQuery('FIFA president slaps Lamine Yamal. '), 'FIFA president slaps Lamine Yamal');
  assert.equal(searchQuery('曼联 足球'), '曼联 足球');
  assert.equal(searchQuery('Jean-Luc Mélenchon'), 'Jean-Luc Mélenchon');
  assert.match(TERMS_NOTE, /GDELT Project \(https:\/\/www\.gdeltproject\.org\/\)/);
  assert.match(TERMS_NOTE, /personal, non-commercial/);
  assert.match(TERMS_NOTE, /no article text is stored or summarised/);
});

test('config: defaults are 6 s spacing, 20 s timeout, 2 retries, 7 day cache; providers are configurable', () => {
  const c = newsConfig({});
  assert.deepEqual([c.minSpacingMs, c.timeoutMs, c.maxRetries, c.cacheTtlMs], [6000, 20000, 2, 7 * 24 * 3600 * 1000]);
  assert.deepEqual(c.providers, ['gdelt', 'google_news_rss']);
  assert.deepEqual(newsConfig({ NEWS_PROVIDERS: 'gdelt' }).providers, ['gdelt']);
});
