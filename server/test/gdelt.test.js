import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RATE_LIMIT_MESSAGE, searchGdelt } from '../src/gdelt.js';

const ARTICLES = [{ title: 'Flood update', url: 'https://example.org/a', source: 'example.org', date: '20261023' }];
const tooMany = () => Object.assign(new Error('Request failed with status code 429'), { response: { status: 429 } });

async function tempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'gdelt-test-'));
}

test('a live result is cached and served from cache with its original retrieval time', async () => {
  const cacheDir = await tempDir();
  let calls = 0;
  const request = async () => (calls++, ARTICLES);
  const first = await searchGdelt('Flood Bengaluru', { cacheDir, request, retryDelayMs: 0 });
  assert.equal(first.source, 'live');
  const second = await searchGdelt('  flood bengaluru ', { cacheDir, request, retryDelayMs: 0 });
  assert.equal(second.source, 'cache');
  assert.equal(second.retrieved_at, first.retrieved_at);
  assert.deepEqual(second.articles, ARTICLES);
  assert.equal(calls, 1);
});

test('cache entries expire after the TTL', async () => {
  const cacheDir = await tempDir();
  let calls = 0;
  const request = async () => (calls++, ARTICLES);
  let clock = Date.parse('2026-10-23T00:00:00Z');
  const now = () => clock;
  await searchGdelt('flood', { cacheDir, request, now, ttlMs: 1000, retryDelayMs: 0 });
  clock += 2000;
  const result = await searchGdelt('flood', { cacheDir, request, now, ttlMs: 1000, retryDelayMs: 0 });
  assert.equal(result.source, 'live');
  assert.equal(calls, 2);
});

test('a 429 is retried once, then succeeds', async () => {
  const cacheDir = await tempDir();
  let calls = 0;
  const request = async () => {
    calls++;
    if (calls === 1) throw tooMany();
    return ARTICLES;
  };
  const result = await searchGdelt('flood', { cacheDir, request, retryDelayMs: 1 });
  assert.equal(calls, 2);
  assert.equal(result.source, 'live');
  assert.equal(result.rate_limited, false);
});

test('persistent 429 reports rate limiting with no invented results', async () => {
  const cacheDir = await tempDir();
  let calls = 0;
  const request = async () => {
    calls++;
    throw tooMany();
  };
  const result = await searchGdelt('flood', { cacheDir, request, retryDelayMs: 1 });
  assert.equal(calls, 2);
  assert.equal(result.rate_limited, true);
  assert.deepEqual(result.articles, []);
  assert.equal(result.error, RATE_LIMIT_MESSAGE);
});

test('when rate-limited, an expired cache entry is offered and labelled stale', async () => {
  const cacheDir = await tempDir();
  let clock = Date.parse('2026-10-22T00:00:00Z');
  const now = () => clock;
  const first = await searchGdelt('flood', { cacheDir, request: async () => ARTICLES, now, ttlMs: 1000 });
  clock += 2 * 24 * 3600 * 1000;
  const result = await searchGdelt('flood', {
    cacheDir,
    now,
    ttlMs: 1000,
    retryDelayMs: 1,
    request: async () => {
      throw tooMany();
    },
  });
  assert.equal(result.source, 'stale-cache');
  assert.equal(result.retrieved_at, first.retrieved_at);
  assert.equal(result.rate_limited, true);
  assert.deepEqual(result.articles, ARTICLES);
});
