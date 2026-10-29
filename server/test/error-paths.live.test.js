// Error paths against the RUNNING API (npm run demo). Skipped when the API is not up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { openAsBlob } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const api = process.env.API_URL || 'http://localhost:8000';
const up = await fetch(`${api}/health`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok).catch(() => false);
const skip = !up && 'API is not running (npm run demo)';
const uploads = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../uploads');
const countUploads = async () => (await fs.readdir(uploads)).filter((f) => f !== '.gitkeep').length;

async function tmp(name, bytes) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'traceframe-err-'));
  const file = path.join(dir, name);
  await fs.writeFile(file, bytes);
  return file;
}

async function post(file, extra = {}) {
  const form = new FormData();
  form.append('file', await openAsBlob(file), path.basename(file));
  form.append('query', extra.query ?? '');
  return fetch(`${api}/api/v1/analyses`, { method: 'POST', body: form });
}

test('upload over the limit is refused with a clear message and leaves no partial file', { skip, timeout: 120000 }, async () => {
  const limitMb = (await (await fetch(`${api}/api/v1/limits`)).json()).max_upload_mb;
  const big = path.join(os.tmpdir(), `traceframe-big-${process.pid}.mp4`);
  const handle = await fs.open(big, 'w');
  await handle.truncate((limitMb + 1) * 1024 * 1024); // sparse file, one MB over the limit
  await handle.close();
  const before = await countUploads();
  try {
    const response = await post(big);
    assert.equal(response.status, 413);
    const body = await response.json();
    assert.match(body.detail, new RegExp(`upload limit is ${limitMb} MB`));
    assert.equal(await countUploads(), before, 'no partial upload may be left behind');
  } finally {
    await fs.rm(big, { force: true });
  }
});

test('unsupported extension is refused and nothing is stored', { skip }, async () => {
  const file = await tmp('notes.txt', 'hello');
  const before = await countUploads();
  const response = await post(file);
  assert.equal(response.status, 400);
  assert.match((await response.json()).detail, /Unsupported or missing video extension/);
  assert.equal(await countUploads(), before);
});

test('an over-long search query is refused', { skip }, async () => {
  const file = await tmp('clip.mp4', crypto.randomBytes(2048));
  const before = await countUploads();
  const response = await post(file, { query: 'x'.repeat(251) });
  assert.equal(response.status, 400);
  assert.match((await response.json()).detail, /Search query too long/);
  assert.equal(await countUploads(), before, 'the rejected upload is deleted');
});

test('a corrupt video becomes a FAILED job with a reason; no result, no engine verdicts', { skip, timeout: 90000 }, async () => {
  const file = await tmp('corrupt.mp4', crypto.randomBytes(50_000));
  const response = await post(file);
  assert.equal(response.status, 202);
  const { id } = await response.json();
  let status;
  for (let i = 0; i < 60; i++) {
    status = await (await fetch(`${api}/api/v1/analyses/${id}`)).json();
    if (['COMPLETED', 'FAILED'].includes(status.status)) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  assert.equal(status.status, 'FAILED');
  assert.ok(status.error && status.error.length > 0, 'a reason is recorded');
  assert.match(status.error, /could not be read as a video/);
  assert.doesNotMatch(status.error, /\/Users\/|\/uploads\/|Command failed|ffprobe -v/, 'no server paths or command lines in a user-facing error');
  const results = await fetch(`${api}/api/v1/analyses/${id}/results`);
  assert.equal(results.status, 409);
  assert.equal((await fetch(`${api}/api/v1/analyses/${id}/report.pdf`)).status, 409);
});

test('unknown analysis ids are 404, not 500', { skip }, async () => {
  for (const route of ['', '/results', '/frames', '/waveform', '/report.json']) {
    const response = await fetch(`${api}/api/v1/analyses/000000000000000000000000${route}`);
    assert.equal(response.status, 404, route);
  }
  assert.ok([400, 404].includes((await fetch(`${api}/api/v1/analyses/not-an-id`)).status));
});
