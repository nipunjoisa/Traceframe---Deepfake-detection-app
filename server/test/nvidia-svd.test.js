// The adapter is tested against a real local gRPC server speaking NVIDIA's published proto, so the transport, the
// metadata and the chunking are exercised, not just the mapping. Nothing here contacts NVIDIA unless the live check at
// the bottom finds NVIDIA_API_KEY in the environment.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import {
  analyseNvidiaSvd, CAPACITY_MESSAGE, classifyGrpcError, mapVerdict, NOT_CONFIGURED_MESSAGE, readFinalResult, RETRY_DELAY_MS, THRESHOLD, UPLOAD_NOTICE,
} from '../src/nvidia-svd.js';
import { buildReport, normalizeFinding } from '../src/normalize.js';
import { engineStatuses, ENGINE_STATUS } from '../src/health.js';
import { engineTimeoutMs } from '../src/analyzer.js';
import { ENGINE_REGISTRY } from '../src/registry.js';

const exec = promisify(execFile);
const KEY = 'test-key-not-real-0123456789';
const ENGINE_ID = ENGINE_REGISTRY.nvidia_svd.engine_id;
const expit = (x) => 1 / (1 + Math.exp(-x));
const logit = (p) => Math.log(p / (1 - p));
const final = (p, clips = 3) => ({ final_result: { logit: logit(p), probability: p, csv_data: '', total_clips: clips } });

let dir, mp4WithAudio, webm, server, port;
let behaviour = () => {};
let seen = {};

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tf-nvidia-'));
  mp4WithAudio = path.join(dir, 'a.mp4');
  webm = path.join(dir, 'b.webm');
  await exec('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10:duration=1', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', mp4WithAudio]);
  await exec('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10:duration=1', '-c:v', 'libvpx-vp9', webm]);

  const protoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'protos');
  const definition = protoLoader.loadSync('nvidia/maxine/syntheticvideodetector/v1/syntheticvideodetector.proto', { includeDirs: [protoRoot], keepCase: true, longs: Number, defaults: true, oneofs: true });
  const { SyntheticVideoDetectorService } = grpc.loadPackageDefinition(definition).nvidia.maxine.syntheticvideodetector.v1;
  server = new grpc.Server();
  server.addService(SyntheticVideoDetectorService.service, {
    DetectSyntheticVideo(call) {
      const chunks = [];
      seen = { auth: call.metadata.get('authorization')[0], functionId: call.metadata.get('function-id')[0], chunks: 0 };
      call.on('error', () => {});
      call.on('data', (m) => { chunks.push(m.video_file_data); seen.chunks += 1; });
      call.on('end', async () => {
        seen.bytes = Buffer.concat(chunks);
        await behaviour(call);
      });
    },
  });
  port = await new Promise((resolve, reject) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))));
});

after(async () => {
  server?.forceShutdown();
  await fs.rm(dir, { recursive: true, force: true });
});

const env = (extra = {}) => ({ NVIDIA_API_KEY: KEY, NVIDIA_SVD_TARGET: `127.0.0.1:${port}`, ...extra });
const answer = (...messages) => (call) => { for (const m of messages) call.write(m); call.end(); };
const run = (file = mp4WithAudio, options = {}) => analyseNvidiaSvd(file, { metadata: { duration_seconds: 1 }, timeoutMs: 8000, env: env(), requested: true, ...options });
const asFinding = (out) => normalizeFinding({ engine_id: 'nvidia_svd', execution_status: 'COMPLETED', response: null, ...out, duration_ms: 5 });

test('success: the documented metadata and stream are sent, and DETECTED comes from the threshold', async () => {
  behaviour = answer({ keepalive: {} }, { clip_result: { index: 7, logit: 2 } }, final(0.9));
  const out = await run();
  assert.equal(seen.auth, `Bearer ${KEY}`);
  assert.equal(seen.functionId, '847b6e53-0133-452d-ab85-d7acf3ace723');
  assert.ok(seen.chunks >= 1);
  assert.equal(out.response.outcome, 'DETECTED');
  const f = asFinding(out);
  assert.equal(f.engine_id, ENGINE_ID);
  assert.equal(f.outcome, 'DETECTED');
  assert.equal(f.calibration, undefined); // calibration is no longer reported
  assert.equal(f.confidence, null);
  assert.ok(Math.abs(f.raw_score - 0.9) < 1e-6);
  assert.ok(f.limitations.some((l) => /uploaded to NVIDIA/.test(l)));
  assert.ok(f.evidence.items.some((e) => e.metric === 'threshold_source' && /docs\/v1\.md/.test(e.value)));
  assert.equal(f.provenance.source, 'hosted API');
});

test('audio is not uploaded, and a compliant H.264 MP4 is copied without a re-encode warning', async () => {
  behaviour = answer(final(0.05));
  const out = await run();
  const sent = path.join(dir, 'sent.mp4');
  await fs.writeFile(sent, seen.bytes);
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name', '-of', 'json', sent]);
  const streams = JSON.parse(stdout).streams;
  assert.deepEqual(streams.map((s) => s.codec_type), ['video']);
  assert.equal(streams[0].codec_name, 'h264');
  assert.deepEqual(out.response.warnings.filter((w) => !w.startsWith('TEST:')), []);
  assert.equal(asFinding(out).outcome, 'NOT_DETECTED');
});

test('VP9 WebM is re-encoded to H.264 MP4, and the card says so', async () => {
  behaviour = answer(final(0.9));
  const out = await run(webm);
  const sent = path.join(dir, 'sent2.mp4');
  await fs.writeFile(sent, seen.bytes);
  const { stdout } = await exec('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'json', sent]);
  assert.equal(JSON.parse(stdout).streams[0].codec_name, 'h264');
  assert.ok(out.response.warnings.some((w) => /re-encoded.*may reduce detection accuracy/.test(w)));
  assert.ok(asFinding(out).warnings.some((w) => /vp9/.test(w)));
});

test('the temporary upload copy is removed afterwards', async () => {
  const leftovers = async () => (await fs.readdir(os.tmpdir())).filter((f) => f.startsWith('traceframe-nvidia-')).length;
  const before_ = await leftovers();
  behaviour = answer(final(0.9));
  await run();
  behaviour = (call) => call.emit('error', { code: grpc.status.INTERNAL, details: 'x' });
  await run();
  assert.ok((await leftovers()) <= before_);
});

test('threshold is NVIDIA\'s 0.3, and reads near it are marginal through the platform gate', () => {
  assert.equal(THRESHOLD, 0.3);
  assert.equal(mapVerdict(0.31).outcome, 'DETECTED');
  assert.equal(mapVerdict(0.3).outcome, 'NOT_DETECTED');
  assert.equal(mapVerdict(0.3).margin, 0);
  assert.equal(mapVerdict(1).margin, 1);
  assert.equal(mapVerdict(0).margin, 1);
});

test('a read close to the threshold is INCONCLUSIVE (marginal), not DETECTED', async () => {
  behaviour = answer(final(0.35));
  const f = asFinding(await run());
  assert.equal(f.outcome, 'INCONCLUSIVE');
  assert.equal(f.inconclusive_reason, 'marginal');
  assert.equal(f.evidence.reported_outcome, 'DETECTED');
});

const LEAK = 'secret upstream detail';
for (const [name, code, details, message, statusName] of [
  ['RESOURCE_EXHAUSTED', grpc.status.RESOURCE_EXHAUSTED, LEAK, CAPACITY_MESSAGE, 'RESOURCE_EXHAUSTED'],
  ['INVALID_ARGUMENT', grpc.status.INVALID_ARGUMENT, LEAK, 'NVIDIA rejected the video format or size.', 'INVALID_ARGUMENT'],
  ['INVALID_ARGUMENT with a limit', grpc.status.INVALID_ARGUMENT, `${LEAK}: maximum file size is 50 MB`, "NVIDIA rejected the video format or size. NVIDIA's stated limit: 50 MB.", 'INVALID_ARGUMENT'],
  ['a format error under another status', grpc.status.FAILED_PRECONDITION, `${LEAK}: unsupported codec`, 'NVIDIA rejected the video format or size.', 'FAILED_PRECONDITION'],
  ['UNAUTHENTICATED', grpc.status.UNAUTHENTICATED, LEAK, 'NVIDIA did not accept the API key.', 'UNAUTHENTICATED'],
  ['PERMISSION_DENIED', grpc.status.PERMISSION_DENIED, LEAK, 'NVIDIA did not accept the API key.', 'PERMISSION_DENIED'],
  ['DEADLINE_EXCEEDED', grpc.status.DEADLINE_EXCEEDED, LEAK, 'NVIDIA did not answer in time.', 'DEADLINE_EXCEEDED'],
  ['UNAVAILABLE', grpc.status.UNAVAILABLE, LEAK, 'NVIDIA did not answer in time.', 'UNAVAILABLE'],
  ['INTERNAL', grpc.status.INTERNAL, LEAK, 'NVIDIA returned an error (INTERNAL).', 'INTERNAL'],
  ['NOT_FOUND', grpc.status.NOT_FOUND, LEAK, 'NVIDIA returned an error (NOT_FOUND).', 'NOT_FOUND'],
]) {
  test(`error (${name}) is INCONCLUSIVE with its own message; status name goes to audit and log; no key or NVIDIA text leaks`, async () => {
    behaviour = (call) => call.emit('error', { code, details });
    const statuses = [];
    const logged = [];
    // A short budget, so this checks the message and not the retry.
    const out = await run(mp4WithAudio, { onStatus: (s) => statuses.push(s), log: (l) => logged.push(l) });
    assert.equal(out.execution_status, 'FAILED');
    assert.equal(out.finding, message);
    assert.deepEqual(statuses, [statusName]);
    assert.ok(logged.some((l) => l.includes(statusName)));
    const f = asFinding(out);
    assert.equal(f.outcome, 'INCONCLUSIVE');
    assert.equal(f.inconclusive_reason, 'failed');
    assert.equal(f.raw_score, null);
    const text = JSON.stringify(f) + logged.join();
    assert.ok(!text.includes(KEY));
    assert.ok(!text.includes(LEAK));
    assert.ok(!text.includes(mp4WithAudio));
    assert.ok(!text.includes(os.tmpdir()));
  });
}

test('an unrecognised status code cannot put anything but a gRPC name in the message', () => {
  for (const code of [999, 'NOPE', undefined, 'toString']) {
    const { status, message } = classifyGrpcError({ code, details: LEAK });
    assert.equal(status, 'UNKNOWN');
    assert.equal(message, 'NVIDIA returned an error (UNKNOWN).');
  }
});

// Retry: a scripted detector stands in for the transport, and the wait is recorded instead of slept.
const scripted = (...steps) => {
  const calls = [];
  const detect = async () => {
    const step = steps[calls.length];
    calls.push(step);
    if (step.answer) return step.answer;
    const { status, message, retry } = classifyGrpcError(step);
    throw Object.assign(new Error(message), { readable: true, grpcStatus: status, retry });
  };
  return { detect, calls };
};
const capacity = { code: grpc.status.RESOURCE_EXHAUSTED, details: 'rate limit exceeded' };
const good = { answer: { finalResult: final(0.9).final_result, clips: 3 } };
const retryRun = async (steps, extra = {}) => {
  const { detect, calls } = scripted(...steps);
  const waits = [], statuses = [], logged = [];
  let sends = 0;
  const out = await run(mp4WithAudio, {
    detect, timeoutMs: 120000, sleep: async (ms) => { waits.push(ms); }, onStatus: (s) => statuses.push(s), onSend: () => { sends += 1; }, log: (l) => logged.push(l), ...extra,
  });
  return { out, calls, waits, statuses, logged, sends };
};

test('RESOURCE_EXHAUSTED retries once after 20 seconds, and a success then counts', async () => {
  const { out, calls, waits, statuses, sends } = await retryRun([capacity, good]);
  assert.equal(RETRY_DELAY_MS, 20000);
  assert.deepEqual(waits, [20000]);
  assert.equal(calls.length, 2);
  assert.equal(sends, 2);
  assert.deepEqual(statuses, ['RESOURCE_EXHAUSTED', 'OK']);
  assert.equal(asFinding(out).outcome, 'DETECTED');
});

test('RESOURCE_EXHAUSTED twice stops after one retry and is INCONCLUSIVE', async () => {
  const { out, calls, waits, statuses } = await retryRun([capacity, capacity, good]);
  assert.equal(calls.length, 2);
  assert.deepEqual(waits, [20000]);
  assert.deepEqual(statuses, ['RESOURCE_EXHAUSTED', 'RESOURCE_EXHAUSTED']);
  assert.equal(out.finding, CAPACITY_MESSAGE);
  assert.equal(asFinding(out).outcome, 'INCONCLUSIVE');
});

test('the retry reports its own failure when that differs', async () => {
  const { out, statuses } = await retryRun([capacity, { code: grpc.status.UNAUTHENTICATED, details: '' }]);
  assert.deepEqual(statuses, ['RESOURCE_EXHAUSTED', 'UNAUTHENTICATED']);
  assert.equal(out.finding, 'NVIDIA did not accept the API key.');
});

for (const [name, details, message] of [
  ['gRPC message limit', 'Received message larger than max (209715200 vs. 4194304)', "NVIDIA rejected the video format or size. NVIDIA's stated limit: 4 MB."],
  ['request too large', 'request too large', 'NVIDIA rejected the video format or size.'],
  ['file size limit', 'file size limit exceeded', 'NVIDIA rejected the video format or size.'],
]) {
  test(`RESOURCE_EXHAUSTED rejected as too large (${name}) is a size error and is not retried`, async () => {
    const { out, calls, waits, statuses } = await retryRun([{ code: grpc.status.RESOURCE_EXHAUSTED, details }, good]);
    assert.equal(calls.length, 1);
    assert.deepEqual(waits, []);
    assert.deepEqual(statuses, ['RESOURCE_EXHAUSTED']);
    assert.equal(out.finding, message);
    assert.equal(asFinding(out).outcome, 'INCONCLUSIVE');
  });
}

for (const details of ['rate limit exceeded', 'Too many requests', 'quota exceeded', 'credits exhausted', '']) {
  test(`capacity wording is not mistaken for a size error: ${JSON.stringify(details)}`, () => {
    const { message, retry } = classifyGrpcError({ code: grpc.status.RESOURCE_EXHAUSTED, details });
    assert.equal(message, CAPACITY_MESSAGE);
    assert.equal(retry, true);
  });
}

test('no other status is retried', async () => {
  for (const code of [grpc.status.UNAUTHENTICATED, grpc.status.PERMISSION_DENIED, grpc.status.INVALID_ARGUMENT, grpc.status.DEADLINE_EXCEEDED, grpc.status.UNAVAILABLE, grpc.status.INTERNAL]) {
    const { calls, waits } = await retryRun([{ code, details: '' }, good]);
    assert.equal(calls.length, 1);
    assert.deepEqual(waits, []);
  }
});

test('no retry when too little of the time budget would be left after the wait', async () => {
  const { out, calls, waits } = await retryRun([capacity, good], { timeoutMs: 40000 });
  assert.equal(calls.length, 1);
  assert.deepEqual(waits, []);
  assert.equal(out.finding, CAPACITY_MESSAGE);
});

test('a failure with no gRPC status logs nothing and leaves no status name', async () => {
  const statuses = [], logged = [];
  const out = await run(mp4WithAudio, { detect: async () => { throw new Error('/secret/server/path'); }, onStatus: (s) => statuses.push(s), log: (l) => logged.push(l) });
  assert.equal(out.finding, 'NVIDIA could not be called.');
  assert.deepEqual(statuses, []);
  assert.deepEqual(logged, []);
});

test('the status names reach audit.nvidia in the report; older jobs without them still work', () => {
  const upload = { requested: true, sent: true, sent_at: '2026-11-03T00:00:00.000Z' };
  const report = (nvidia_upload) => buildReport({ engines: [], metadata: {}, nvidia_upload }).audit.nvidia;
  assert.deepEqual(report({ ...upload, grpc_statuses: ['RESOURCE_EXHAUSTED', 'OK'] }).grpc_statuses, ['RESOURCE_EXHAUSTED', 'OK']);
  assert.deepEqual(report(upload).grpc_statuses, []);
});

test('timeout: a silent server becomes INCONCLUSIVE with a readable message', async () => {
  behaviour = () => {}; // never answers
  const out = await run(mp4WithAudio, { timeoutMs: 1500 });
  assert.equal(out.execution_status, 'FAILED');
  assert.equal(out.finding, 'NVIDIA did not answer in time.');
  assert.equal(asFinding(out).outcome, 'INCONCLUSIVE');
});

test('an unreachable service is INCONCLUSIVE, never a crash', async () => {
  const out = await analyseNvidiaSvd(mp4WithAudio, { metadata: { duration_seconds: 1 }, timeoutMs: 4000, env: env({ NVIDIA_SVD_TARGET: '127.0.0.1:9' }), requested: true });
  assert.equal(out.execution_status, 'FAILED');
  assert.equal(out.finding, 'NVIDIA did not answer in time.');
});

for (const [name, messages] of [
  ['no final result', [{ clip_result: { index: 1, logit: 1 } }]],
  ['empty final result', [{ final_result: {} }]],
  ['no clips', [final(0.9, 0)]],
  ['logit and probability disagree', [{ final_result: { logit: -5, probability: 0.9, csv_data: '', total_clips: 3 } }]],
]) {
  test(`malformed response (${name}) is INCONCLUSIVE and no number is invented`, async () => {
    behaviour = answer(...messages);
    const out = await run();
    assert.equal(out.execution_status, 'FAILED');
    const f = asFinding(out);
    assert.equal(f.outcome, 'INCONCLUSIVE');
    assert.equal(f.raw_score, null);
    assert.equal(f.confidence, null);
  });
}

test('readFinalResult rejects non-numbers and out-of-range values', () => {
  assert.throws(() => readFinalResult(null));
  assert.throws(() => readFinalResult({ logit: 'x', probability: 0.5, total_clips: 1 }));
  assert.throws(() => readFinalResult({ logit: 100, probability: 2, total_clips: 1 }));
  assert.throws(() => readFinalResult({ logit: NaN, probability: 0.5, total_clips: 1 }));
  assert.ok(Math.abs(readFinalResult({ logit: 0, probability: expit(0), total_clips: 1 }).probability - 0.5) < 1e-9);
});

test('no key: nothing is sent, the engine says so plainly, and it is not a coverage gap', async () => {
  seen = {};
  const out = await analyseNvidiaSvd(mp4WithAudio, { metadata: { duration_seconds: 1 }, env: { NVIDIA_SVD_TARGET: `127.0.0.1:${port}` } });
  assert.deepEqual(seen, {});
  assert.equal(out.execution_status, 'UNAVAILABLE');
  assert.equal(out.finding, NOT_CONFIGURED_MESSAGE);

  const f = normalizeFinding({ engine_id: 'nvidia_svd', execution_status: 'UNAVAILABLE', finding: out.finding });
  assert.equal(f.outcome, 'INCONCLUSIVE');
  assert.equal(f.inconclusive_reason, 'not_configured');
  assert.match(f.notes, /needs NVIDIA_API_KEY/);

  const other = { engine_id: 'aigvdet', execution_status: 'COMPLETED', response: { outcome: 'NOT_DETECTED', p_fake: 0.1 } };
  const without = buildReport({ engines: [other], metadata: { has_audio: false } });
  const withEngine = buildReport({ engines: [other, { engine_id: 'nvidia_svd', execution_status: 'UNAVAILABLE', finding: out.finding }], metadata: { has_audio: false } });
  assert.deepEqual(withEngine.summary.counts, without.summary.counts);
  assert.equal(withEngine.summary.line, without.summary.line);
  assert.equal(withEngine.summary.coverage_note, without.summary.coverage_note);
});

test('the adapter fails closed: with a key, anything but requested=true sends nothing', async () => {
  for (const options of [{}, { requested: false }, { requested: 'true' }, { requested: 1 }]) {
    seen = {};
    let sendFired = false;
    const out = await analyseNvidiaSvd(mp4WithAudio, { metadata: { duration_seconds: 1 }, env: env(), onSend: () => { sendFired = true; }, ...options });
    assert.deepEqual(seen, {});
    assert.equal(sendFired, false);
    assert.equal(out.execution_status, 'NOT_REQUESTED');
    assert.equal(out.finding, 'Not requested for this upload');
  }
});

test('no key beats requested: a ticked upload with no key still reports needs NVIDIA_API_KEY and sends nothing', async () => {
  seen = {};
  const out = await analyseNvidiaSvd(mp4WithAudio, { metadata: { duration_seconds: 1 }, env: { NVIDIA_SVD_TARGET: `127.0.0.1:${port}` }, requested: true });
  assert.deepEqual(seen, {});
  assert.equal(out.finding, NOT_CONFIGURED_MESSAGE);
});

test('engine status says "needs NVIDIA_API_KEY" and never returns the key', async () => {
  const find = (list) => list.find((e) => e.id === ENGINE_ID);
  const off = find(await engineStatuses({}));
  assert.equal(off.status, ENGINE_STATUS.NOT_CONFIGURED);
  assert.equal(off.detail, 'needs NVIDIA_API_KEY');
  const on = find(await engineStatuses({ NVIDIA_API_KEY: KEY }));
  assert.equal(on.status, ENGINE_STATUS.KEY_SET);
  assert.ok(!JSON.stringify(on).includes(KEY));
});

test('too long and oversize input are INCONCLUSIVE and are not uploaded', async () => {
  seen = {};
  const long = await analyseNvidiaSvd(mp4WithAudio, { metadata: { duration_seconds: 301 }, env: env(), requested: true });
  assert.deepEqual(seen, {});
  const longFinding = asFinding(long);
  assert.equal(longFinding.outcome, 'INCONCLUSIVE');
  assert.equal(longFinding.inconclusive_reason, 'out_of_range');
  assert.match(longFinding.notes, /Not sent to NVIDIA: the video is longer than 300 s/);

  const big = await analyseNvidiaSvd(mp4WithAudio, { metadata: { duration_seconds: 1 }, env: env({ NVIDIA_SVD_MAX_MB: '0.000001' }), requested: true });
  assert.deepEqual(seen, {});
  assert.match(asFinding(big).notes, /larger than/);
});

test('a video that cannot be prepared is INCONCLUSIVE', async () => {
  const junk = path.join(dir, 'junk.mp4');
  await fs.writeFile(junk, crypto.randomBytes(512));
  const out = await run(junk);
  assert.equal(out.execution_status, 'FAILED');
  assert.match(out.finding, /could not be prepared/);
});

test('its own timeout setting is honoured, and the notice names the upload', () => {
  assert.equal(engineTimeoutMs('nvidia_svd', {}), 150000);
  assert.equal(engineTimeoutMs('nvidia_svd', { NVIDIA_SVD_TIMEOUT_MS: '9000' }), 9000);
  assert.equal(UPLOAD_NOTICE, 'Uploads the video to NVIDIA. Demo use only. Do not use on videos that show faces, instead report as INCONCLUSIVE and let the other engines work on videos that use faces.  Results must not be published.'); // the one place the wording is pinned; everything else uses the constant
});

// Sends a generated test pattern only (no people, no audio).
test('LIVE: the hosted API answers a test pattern', { skip: process.env.NVIDIA_API_KEY ? false : 'NVIDIA_API_KEY is not in the environment' }, async () => {
  const pattern = path.join(dir, 'pattern.mp4');
  await exec('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=640x480:rate=25:duration=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', pattern]);
  const out = await analyseNvidiaSvd(pattern, { metadata: { duration_seconds: 4 }, timeoutMs: 120000, requested: true });
  assert.ok(out.response, out.finding);
  assert.ok(typeof out.response.p_fake === 'number');
});
