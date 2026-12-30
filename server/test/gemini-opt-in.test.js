// The promise: nothing is sent to Google unless the Gemini box was ticked for that upload. This drives the real upload
// route and job pipeline, with a key configured, against a local mock of the Gemini API that counts every call.
// Throwaway database; other engines' URLs are blanked so nothing else is called. Skipped if MongoDB is not running.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { startMockGemini } from '../../scripts/test-helpers/mock-gemini.mjs';
import { UPLOAD_NOTICE } from '../src/gemini.js';

const exec = promisify(execFile);
const KEY = 'dummy-gemini-key-not-real';
const uri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/traceframe_test';

for (const name of ['LAYER1_API_URL', 'DEEPFAKEBENCH_API_URL', 'DEEPFAKEBENCH_EFFNB4_API_URL', 'DEEPFAKEBENCH_UCF_API_URL', 'DEEPFAKEBENCH_SPSL_API_URL', 'AASIST_API_URL', 'SYNCNET_API_URL', 'AIGVDET_API_URL', 'NVIDIA_API_KEY']) process.env[name] = '';
process.env.LAYER1_SUBPROCESS = 'off';
process.env.LAYER1_PYTHON = '/nonexistent';

let mock, server, base, dir, clip, mongoose, Analysis, ready = false;
const created = [];

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tf-gemini-'));
  clip = path.join(dir, 'clip.mp4');
  await exec('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip]);
  mock = await startMockGemini();
  process.env.GEMINI_API_KEY = KEY;
  process.env.GEMINI_API_BASE = mock.base;
  mongoose = (await import('mongoose')).default;
  Analysis = (await import('../src/models/Analysis.js')).default;
  const { start } = await import('../src/index.js');
  try {
    server = await start({ port: 0, mongoUri: uri });
    await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
    base = `http://127.0.0.1:${server.address().port}`;
    ready = true;
  } catch { ready = false; }
});

after(async () => {
  for (const item of created) await fs.rm(item, { force: true }).catch(() => {});
  if (ready) await Analysis.deleteMany({});
  server?.close();
  await mongoose?.disconnect();
  await mock?.stop();
  delete process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_BASE;
  await fs.rm(dir, { recursive: true, force: true });
});

async function upload(fields = {}) {
  const body = new FormData();
  body.append('file', new Blob([await fs.readFile(clip)]), 'clip.mp4');
  body.append('query', '');
  for (const [k, v] of Object.entries(fields)) body.append(k, v);
  const job = await (await fetch(`${base}/api/v1/analyses`, { method: 'POST', body })).json();
  for (let i = 0; i < 300; i += 1) {
    const s = await (await fetch(`${base}/api/v1/analyses/${job.id}`)).json();
    if (s.status === 'COMPLETED' || s.status === 'FAILED') break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const item = await Analysis.findById(job.id);
  created.push(item.sourcePath);
  const report = await (await fetch(`${base}/api/v1/analyses/${job.id}/results`)).json();
  const row = (id) => report.findings.find((f) => f.engine_id === id);
  return { item, report, face: row('face.semantic.gemini'), scene: row('fullscene.semantic.gemini') };
}
const skip = (t) => { if (!ready) { t.skip('MongoDB is not running'); return true; } return false; };

test('with a key, the upload screen offers the choice, with the notice', async (t) => {
  if (skip(t)) return;
  const limits = await (await fetch(`${base}/api/v1/limits`)).json();
  assert.equal(limits.gemini_upload.notice, UPLOAD_NOTICE);
  assert.match(limits.gemini_upload.notice, /with its audio/);
});

test('an UNTICKED upload makes zero calls to Google, with a key configured', async (t) => {
  if (skip(t)) return;
  const before_ = mock.state.calls;
  for (const fields of [{}, { gemini: 'yes' }, { gemini: '1' }, { gemini: 'TRUE' }]) {
    const { item, report, face, scene } = await upload(fields);
    assert.equal(item.geminiRequested, false);
    assert.equal(face.inconclusive_reason, 'not_requested');
    assert.equal(scene.inconclusive_reason, 'not_requested');
    assert.equal(report.semantic.status, 'not_requested');
    assert.equal(report.audit.gemini.sent, false);
  }
  assert.equal(mock.state.calls - before_, 0);
});

test('a TICKED upload sends the video once, gets both rows and the description, and deletes the file', async (t) => {
  if (skip(t)) return;
  const before_ = { ...mock.state };
  const { item, report, face, scene } = await upload({ gemini: 'true' });
  assert.equal(item.geminiRequested, true);
  assert.equal(mock.state.uploads - before_.uploads, 1);
  assert.equal(mock.state.generates - before_.generates, 2);
  assert.equal(mock.state.deletes - before_.deletes, 1);
  assert.equal(face.outcome, 'DETECTED');
  assert.equal(scene.outcome, 'NOT_DETECTED');
  assert.equal(report.semantic.status, 'ok');
  assert.equal(report.semantic.result.claims.length, 1);
  assert.equal(report.audit.gemini.sent, true);
  assert.equal(report.audit.gemini.deleted, true);
  assert.ok(!JSON.stringify(report).includes(KEY));
  // The PDF builds with the new sections.
  const pdf = await fetch(`${base}/api/v1/analyses/${item.id}/report.pdf`);
  assert.equal(pdf.status, 200);
});

test('fact-check route for one claim: plain status without a key', async (t) => {
  if (skip(t)) return;
  delete process.env.GOOGLE_FACTCHECK_API_KEY;
  const r = await (await fetch(`${base}/api/v1/factcheck`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: 'The election has been moved' }) })).json();
  assert.equal(r.status, 'NOT_CONFIGURED');
  assert.equal((await fetch(`${base}/api/v1/factcheck`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: 'ab' }) })).status, 400);
});
