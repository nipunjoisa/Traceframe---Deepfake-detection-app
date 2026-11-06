import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FACT_CHECK_URL, classifyFailure, searchFactChecks } from '../src/fact-check.js';
import { buildReport } from '../src/normalize.js';

const KEY = 'test-key-not-real';
const env = { GOOGLE_FACTCHECK_API_KEY: KEY };
const failing = (status, body) => ({ get: async () => { throw Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data: body } }); } });
const last = {};
const answering = (data) => ({ get: async (url, opts) => { last.url = url; last.opts = opts; return { status: 200, data }; } });

test('no key: NOT_CONFIGURED, and no request is made', async () => {
  let called = false;
  for (const value of [undefined, '', '   ']) {
    const r = await searchFactChecks('claim text', { env: { GOOGLE_FACTCHECK_API_KEY: value }, http: { get: async () => { called = true; } } });
    assert.equal(r.status, 'NOT_CONFIGURED');
  }
  assert.equal(called, false);
});

test('200 with claims: OK, calls claims:search with the key, query cut to 150 and pageSize 5', async () => {
  const http = answering({ claims: [{ text: 'A claim', claimant: 'Someone', claimReview: [{ publisher: { name: 'P' }, textualRating: 'False' }] }] });
  const r = await searchFactChecks('x'.repeat(300), { env, http });
  assert.equal(r.status, 'OK');
  assert.equal(r.checks[0].reviews[0].textualRating, 'False');
  assert.equal(last.url, FACT_CHECK_URL);
  assert.equal(last.opts.params.query.length, 150);
  assert.equal(last.opts.params.pageSize, 5);
  assert.equal(last.opts.params.key, KEY);
});

test('200 with no claims: NO_RESULTS (worked, nothing found), distinct from a failure', async () => {
  for (const body of [{}, { claims: [] }]) assert.equal((await searchFactChecks('q', { env, http: answering(body) })).status, 'NO_RESULTS');
});

test('400 API key not valid and 403 key restrictions: KEY_REJECTED', async () => {
  const bad400 = { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } };
  const bad403 = { error: { code: 403, message: 'Requests to this API are blocked.', status: 'PERMISSION_DENIED', details: [{ reason: 'API_KEY_SERVICE_BLOCKED' }] } };
  assert.equal((await searchFactChecks('q', { env, http: failing(400, bad400) })).status, 'KEY_REJECTED');
  assert.equal((await searchFactChecks('q', { env, http: failing(403, bad403) })).status, 'KEY_REJECTED');
  assert.equal((await searchFactChecks('q', { env, http: failing(403, undefined) })).status, 'KEY_REJECTED');
});

test('403 SERVICE_DISABLED: API_NOT_ENABLED, not key rejected', async () => {
  const body = { error: { code: 403, status: 'PERMISSION_DENIED', message: 'Fact Check Tools API has not been used in project 1 before or it is disabled.', details: [{ reason: 'SERVICE_DISABLED' }] } };
  assert.equal((await searchFactChecks('q', { env, http: failing(403, body) })).status, 'API_NOT_ENABLED');
});

test('429: RATE_LIMITED; network error and 500: UNAVAILABLE', async () => {
  assert.equal((await searchFactChecks('q', { env, http: failing(429, { error: { status: 'RESOURCE_EXHAUSTED' } }) })).status, 'RATE_LIMITED');
  assert.equal((await searchFactChecks('q', { env, http: failing(500, {}) })).status, 'UNAVAILABLE');
  assert.equal((await searchFactChecks('q', { env, http: { get: async () => { throw new Error('connect ECONNREFUSED'); } } })).status, 'UNAVAILABLE');
});

test('messages are plain words: no key, no status code, no raw error text', async () => {
  for (const [status, body] of [[400, { error: { message: `API key not valid ${KEY}` } }], [403, {}], [429, {}], [500, {}]]) {
    const r = await searchFactChecks('q', { env, http: failing(status, body) });
    assert.ok(!/\b(40\d|429|500)\b|Request failed|axios/i.test(r.message), r.message);
    assert.ok(!JSON.stringify(r).includes(KEY));
  }
});

test('classifyFailure handles odd bodies', () => {
  assert.equal(classifyFailure(403, 'html page'), 'KEY_REJECTED');
  assert.equal(classifyFailure(404, null), 'UNAVAILABLE');
});

test('the report carries fact_check through normalisation', () => {
  const report = buildReport({ context: { status: 'NO_RESULTS', query: 'q', fact_check: { status: 'KEY_REJECTED', message: 'm' } }, engines: [] });
  assert.equal(report.context.fact_check.status, 'KEY_REJECTED');
});
