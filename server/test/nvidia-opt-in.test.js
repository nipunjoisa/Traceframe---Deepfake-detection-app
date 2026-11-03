// The promise: nothing is sent to NVIDIA unless the box was ticked for that upload. This drives the real upload route and
// job pipeline, with a key configured, against a local mock that counts every gRPC call. Throwaway database; other
// engines' URLs are blanked so nothing else is called. Skipped if MongoDB is not running.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { startMockNvidia } from '../../scripts/test-helpers/mock-nvidia-grpc.mjs';
import { UPLOAD_NOTICE } from '../src/nvidia-svd.js';

const exec = promisify(execFile);
const KEY = 'dummy-test-key-not-real';
const uri = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/traceframe_test';

for (const name of ['LAYER1_API_URL', 'DEEPFAKEBENCH_API_URL', 'DEEPFAKEBENCH_EFFNB4_API_URL', 'DEEPFAKEBENCH_UCF_API_URL', 'DEEPFAKEBENCH_SPSL_API_URL', 'AASIST_API_URL', 'WHISPER_API_URL', 'SYNCNET_API_URL', 'AIGVDET_API_URL', 'DEMAMBA_API_URL']) process.env[name] = '';
process.env.LAYER1_SUBPROCESS = 'off';
process.env.LAYER1_PYTHON = '/nonexistent';
process.env.ANALYST_ENABLED = '1';
process.env.ANALYST_PROVIDER = 'nvidia';

let mock, server, base, dir, clip, mongoose, Analysis, ready = false;
const created = [];

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tf-optin-'));
  clip = path.join(dir, 'clip.mp4');
  await exec('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip]);
  mock = await startMockNvidia();
  process.env.NVIDIA_API_KEY = KEY;
  process.env.NVIDIA_SVD_TARGET = `127.0.0.1:${mock.port}`;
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
  mock?.stop();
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
  return { id: job.id, item, report, finding: report.findings.find((f) => f.engine_id === 'fullscene.frequency.nvidia_svd') };
}
const skip = (t) => { if (!ready) { t.skip('MongoDB is not running'); return true; } return false; };

test('an UNTICKED upload makes zero NVIDIA calls, with a key configured', async (t) => {
  if (skip(t)) return;
  const before_ = mock.state.calls;
  const { item, report, finding } = await upload();
  assert.equal(mock.state.calls - before_, 0);
  assert.equal(item.nvidiaRequested, false);
  assert.equal(finding.outcome, 'INCONCLUSIVE');
  assert.equal(finding.inconclusive_reason, 'not_requested');
  assert.equal(finding.notes, 'Not requested for this upload');
  assert.equal(finding.raw_score, null);
  assert.deepEqual(report.audit.nvidia, { requested: false, sent: false, sent_at: null, grpc_statuses: [] });
});

test('a TICKED upload makes exactly one NVIDIA call, stored and shown with its time', async (t) => {
  if (skip(t)) return;
  const before_ = mock.state.calls;
  const startedAt = Date.now();
  const { item, report, finding } = await upload({ nvidia: 'true' });
  assert.equal(mock.state.calls - before_, 1);
  assert.equal(item.nvidiaRequested, true);
  assert.equal(finding.outcome, 'DETECTED');
  assert.equal(report.audit.nvidia.requested, true);
  assert.equal(report.audit.nvidia.sent, true);
  assert.deepEqual(report.audit.nvidia.grpc_statuses, ['OK']);
  assert.ok(Date.parse(report.audit.nvidia.sent_at) >= startedAt - 1000);
  assert.ok(finding.warnings.some((w) => w.startsWith('TEST:')), 'a loopback answer is labelled as test data');
});

test('only the exact ticked value counts: anything else sends nothing', async (t) => {
  if (skip(t)) return;
  const before_ = mock.state.calls;
  for (const value of ['false', '1', 'on', 'TRUE', 'yes', '']) {
    const { item, finding } = await upload({ nvidia: value });
    assert.equal(item.nvidiaRequested, false, value);
    assert.equal(finding.inconclusive_reason, 'not_requested', value);
  }
  assert.equal(mock.state.calls - before_, 0);
});

test('not requested is excluded from coverage: the summary matches a run without the engine', async (t) => {
  if (skip(t)) return;
  const { report } = await upload();
  assert.equal(report.summary.counts.total, report.findings.filter((f) => !f.informational && !['not_requested', 'not_configured'].includes(f.inconclusive_reason)).length);
  assert.ok(!/not_requested/.test(JSON.stringify(report.summary)));
});

test('the NVIDIA analyst sends no transcript for an unticked upload', async (t) => {
  if (skip(t)) return;
  const { id } = await upload();
  const out = await (await fetch(`${base}/api/v1/analyses/${id}/analyst-summary`, { method: 'POST' })).json();
  assert.equal(out.not_requested, true);
  assert.match(out.message, /only for uploads where NVIDIA was ticked/);
  assert.equal(out.audit, undefined);
});

test('/limits offers the choice with a key and never returns the key', async (t) => {
  if (skip(t)) return;
  const text = await (await fetch(`${base}/api/v1/limits`)).text();
  assert.ok(!text.includes(KEY));
  assert.deepEqual(JSON.parse(text).nvidia_upload, { label: "Also analyse with NVIDIA's hosted detector", notice: UPLOAD_NOTICE });
});
