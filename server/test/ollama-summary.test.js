import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/throwaway'; // importing the app never connects; this is a belt-and-braces guard
import { OllamaSummaryProvider, summarise, summaryConfig } from '../src/news-summary.js';
import { FIRST_CALL_TIMEOUT_MS, KEEP_ALIVE, isWarm, ollamaStatus, resetOllamaState, warmUp, warmState } from '../src/ollama-status.js';
import { app } from '../src/index.js';

const ARTICLES = [{ title: 'Lamine Yamal hit by FIFA president at ceremony', source: 'example.com', date: '2026-10-30' }, { title: 'Manchester United win again', source: 'news.test', date: '2026-10-29' }];
const Q = { query: 'FIFA president slaps Lamine Yamal', articles: ARTICLES };
const GOOD = JSON.stringify({ relevance: 'partially_relevant', matched: [1], summary: 'One headline mentions a FIFA president and Lamine Yamal [1]. Another is about football [2].', gaps: 'Nothing here reports the slap itself.' });
const cfg = (extra = {}) => summaryConfig({ NEWS_LLM_ENABLED: 'true', NEWS_LLM_PROVIDER: 'ollama', ...extra });
const conn = (code) => Object.assign(new Error(code), { code });
const timeoutErr = () => Object.assign(new Error('timeout of 1ms exceeded'), { code: 'ECONNABORTED' });
const run = (http, c = cfg()) => summarise(Q, { config: c, provider: new OllamaSummaryProvider(c, http), retryDelayMs: 0 });
beforeEach(() => resetOllamaState());

test('Ollama not running: plain "not running" message, not "no summariser configured"', async () => {
  const out = await run({ post: async () => { throw conn('ECONNREFUSED'); } });
  assert.equal(out.status, 'unconfigured');
  assert.equal(out.reason, 'not_running');
  assert.match(out.message, /not running/i);
  assert.match(out.message, /ollama serve/);
});

test('model not pulled (404): says which model to pull', async () => {
  const out = await run({ post: async () => ({ status: 404, data: {} }) });
  assert.equal(out.reason, 'model_missing');
  assert.match(out.message, /qwen2\.5:7b-instruct/);
  assert.match(out.message, /ollama pull/);
});

test('first call gets the long timeout, later calls the normal one; the model is kept alive', async () => {
  const seen = [];
  const http = { post: async (_u, body, o) => { seen.push({ timeout: o.timeout, keep: body.keep_alive }); return { status: 200, data: { message: { content: GOOD } } }; } };
  assert.equal((await run(http)).status, 'ok');
  assert.equal((await run(http)).status, 'ok');
  assert.deepEqual(seen.map((s) => s.timeout), [FIRST_CALL_TIMEOUT_MS, 30000]);
  assert.ok(seen.every((s) => s.keep === KEEP_ALIVE));
  assert.equal(isWarm('qwen2.5:7b-instruct'), true);
});

test('cold-start timeout: "still loading", one attempt only; after warm, a plain timeout message', async () => {
  let calls = 0;
  const out = await run({ post: async () => { calls += 1; throw timeoutErr(); } });
  assert.equal(calls, 1);
  assert.equal(out.status, 'failed');
  assert.equal(out.reason, 'loading');
  assert.match(out.message, /still loading/i);
  // warm now: a timeout is a real timeout
  await run({ post: async () => ({ status: 200, data: { message: { content: GOOD } } }) });
  const late = await run({ post: async () => { throw timeoutErr(); } });
  assert.equal(late.reason, 'timeout');
  assert.match(late.message, /longer than 30 seconds/);
});

test('validator is unchanged: a bad answer is rejected with reason "rejected" and the raw text is not shown', async () => {
  const out = await run({ post: async () => ({ status: 200, data: { message: { content: 'The clip is fake.' } } }) });
  assert.equal(out.status, 'failed');
  assert.equal(out.rejected, true);
  assert.equal(out.reason, 'rejected');
  assert.equal(out.audit.validation.ok, false);
});

test('warm-up: tiny request with keep_alive 30m, marks the model warm', async () => {
  let sent;
  const r = await warmUp(cfg(), { http: { post: async (url, body, o) => { sent = { url, body, o }; return { status: 200, data: {} }; } } });
  assert.equal(r.state, 'ready');
  assert.match(sent.url, /\/api\/generate$/);
  assert.equal(sent.body.keep_alive, '30m');
  assert.ok(sent.body.options.num_predict <= 5);
  assert.equal(sent.o.timeout, FIRST_CALL_TIMEOUT_MS);
  assert.equal(isWarm('qwen2.5:7b-instruct'), true);
});

test('warm-up failures are recorded, never thrown', async () => {
  assert.equal((await warmUp(cfg(), { http: { post: async () => { throw conn('ECONNREFUSED'); } } })).reason, 'not_running');
  assert.equal((await warmUp(cfg(), { http: { post: async () => ({ status: 404 }) } })).reason, 'model_missing');
  assert.equal((await warmUp(cfg(), { http: { post: async () => { throw timeoutErr(); } } })).reason, 'timeout');
  assert.equal(isWarm('qwen2.5:7b-instruct'), false);
});

const tags = (names) => ({ status: 200, data: { models: names.map((name) => ({ name })) } });
const statusHttp = ({ installed = ['qwen2.5:7b-instruct'], running = [], down = false } = {}) => ({ get: async (url) => { if (down) throw conn('ECONNREFUSED'); return url.endsWith('/api/tags') ? tags(installed) : tags(running); } });

test('status: not running / model missing / idle / ready', async () => {
  assert.equal((await ollamaStatus(cfg(), { http: statusHttp({ down: true }) })).state, 'not_running');
  assert.equal((await ollamaStatus(cfg(), { http: statusHttp({ installed: ['llama3'] }) })).state, 'model_missing');
  const idle = await ollamaStatus(cfg(), { http: statusHttp() });
  assert.equal(idle.state, 'idle'); assert.equal(idle.installed, true); assert.equal(idle.loaded, false);
  const ready = await ollamaStatus(cfg(), { http: statusHttp({ running: ['qwen2.5:7b-instruct'] }) });
  assert.equal(ready.state, 'ready'); assert.equal(ready.loaded, true);
});

test('status: reports warming while the warm-up request is in flight', async () => {
  let release;
  const slow = { post: () => new Promise((r) => { release = () => r({ status: 200, data: {} }); }) };
  const pending = warmUp(cfg(), { http: slow });
  assert.equal(warmState().state, 'warming');
  const s = await ollamaStatus(cfg(), { http: statusHttp() });
  assert.equal(s.state, 'warming');
  assert.match(s.message, /Warming the local model/);
  release(); await pending;
});

test('status route: 404 with the flag off, a state with it on', async () => {
  delete process.env.NEWS_LLM_ENABLED;
  const server = app.listen(0);
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(`${base}/api/v1/news/summary/status`)).status, 404);
    process.env.NEWS_LLM_ENABLED = 'true'; process.env.NEWS_LLM_PROVIDER = 'stub';
    const on = await fetch(`${base}/api/v1/news/summary/status`);
    assert.equal(on.status, 200);
    assert.equal((await on.json()).state, 'ready');
  } finally { delete process.env.NEWS_LLM_ENABLED; delete process.env.NEWS_LLM_PROVIDER; server.close(); }
});
