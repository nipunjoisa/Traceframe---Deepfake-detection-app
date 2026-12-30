import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  analyseLayer1,
  encoderGuardWarning,
  LAYER1_FROZEN,
  LAYER1_LIMITATIONS,
  LAYER1_REFERENCE_BUILD,
  Layer1SchemaError,
  toAdapterResponse,
} from '../src/layer1.js';
import { buildReport, normalizeFinding } from '../src/normalize.js';

const REFERENCE_PROVENANCE = {
  ffmpeg: 'ffmpeg version 9.0.2 Copyright (c) 2000-2026 the FFmpeg developers',
  libavcodec: '63.  1.102',
  libx264: 'core 165 r3222 b35605a',
  torch: '2.14.1',
  open_clip: '3.3.0',
};

// A layer1.infer/2 document shaped like the real CLI/service output (embedding omitted).
const doc = (over = {}, resultOver = {}) => ({
  schema_version: 'layer1.infer/2',
  provenance: REFERENCE_PROVENANCE,
  checkpoint: '/x/best.pt',
  checkpoint_sha256: LAYER1_FROZEN.checkpoint_sha256,
  sidecar_sha256: 'abc',
  calibrated: true,
  device: 'mps',
  recipe: 'r2',
  n_videos: 1,
  n_ok: 1,
  results: [
    {
      video: '/x/clip.mp4', status: 'ok', logit: -2.29, p_fake: 0.156, decision: 'real', confidence: 0.844,
      threshold_logit: 1.9634, temperature: 1.3544, ood_score: 1344.0, ood_method: 'mahalanobis', ood_p95_val: 883.9,
      model_version: 'f266067/55f916d2/r2', recipe: 'r2', warnings: [], timing_s: { total: 1.05 },
      ...resultOver,
    },
  ],
  ...over,
});

const tmpFile = async () => {
  const file = path.join(os.tmpdir(), `l1-test-${process.pid}-${Math.random().toString(36).slice(2)}.mp4`);
  await fs.writeFile(file, 'not really a video');
  return file;
};

function mockService(handler) {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => handler(req, res, Buffer.concat(chunks)));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, url: `http://127.0.0.1:${server.address().port}/analyse` })));
}

test('happy path through a real HTTP service: real -> NOT_DETECTED, fake -> DETECTED', async () => {
  const file = await tmpFile();
  for (const [resultOver, outcome] of [[{}, 'NOT_DETECTED'], [{ logit: 3.4, p_fake: 0.93, decision: 'fake', confidence: 0.93 }, 'DETECTED']]) {
    const { server, url } = await mockService((req, res, body) => {
      assert.equal(req.method, 'POST');
      assert.equal(req.headers['content-type'], 'application/octet-stream');
      assert.equal(body.toString(), 'not really a video');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(doc({}, resultOver)));
    });
    try {
      const { response, via } = await analyseLayer1(file, { env: { LAYER1_API_URL: url, LAYER1_SUBPROCESS: 'off' }, timeoutMs: 5000 });
      assert.equal(via, 'service');
      assert.equal(response.outcome, outcome);
      assert.equal(response.model_hash, LAYER1_FROZEN.checkpoint_sha256);
      const finding = normalizeFinding({ engine_id: 'layer1_clip', execution_status: 'COMPLETED', response });
      assert.equal(finding.outcome, outcome);
      assert.equal(finding.calibration, undefined); // calibration is no longer reported
      assert.equal(finding.confidence, null);
      assert.ok(finding.raw_score > 0 && finding.raw_score < 1);
      assert.deepEqual(finding.limitations, LAYER1_LIMITATIONS);
      assert.equal(finding.caution, null);
    } finally {
      server.close();
    }
  }
});

test('Layer 1 is gated on its own margin: marginal reads are INCONCLUSIVE, clip 2 is not', async () => {
  const run = (over) => {
    const response = toAdapterResponse(doc({}, over));
    return { response, finding: normalizeFinding({ engine_id: 'layer1_clip', execution_status: 'COMPLETED', response }) };
  };
  // logit 1.9 is 0.063 below the 1.963 threshold: margin 0.016, marginal.
  const marginal = run({ logit: 1.9, p_fake: 0.81, decision: 'real', confidence: 0.19 });
  assert.equal(marginal.finding.outcome, 'INCONCLUSIVE');
  assert.match(marginal.finding.notes, /marginal read\)/);
  assert.equal(marginal.response.decision_confidence, 0.81);
  // the gate boundary is 0.8 logit from the threshold (logit 1.163).
  assert.equal(run({ logit: 1.2, p_fake: 0.70, decision: 'real', confidence: 0.30 }).finding.outcome, 'INCONCLUSIVE');
  assert.equal(run({ logit: 1.1, p_fake: 0.69, decision: 'real', confidence: 0.31 }).finding.outcome, 'NOT_DETECTED');
  // The demo-clip-2 read (logit -2.6165, p(fake) 0.1265) is far from the boundary: margin 1, reported.
  const clip2 = run({ logit: -2.6165, p_fake: 0.1265, decision: 'real', confidence: 0.8735 });
  assert.equal(clip2.response.margin, 1);
  assert.equal(clip2.finding.outcome, 'NOT_DETECTED');
  assert.equal(clip2.finding.raw_score, 0.1265);
});

test('service down falls back to the subprocess; both down is a failure with both reasons', async () => {
  const file = await tmpFile();
  const env = { LAYER1_API_URL: 'http://127.0.0.1:9/analyse' }; // port 9 (discard): connection refused
  const ok = await analyseLayer1(file, { env, timeoutMs: 5000, spawn: async () => doc() });
  assert.equal(ok.via, 'subprocess');
  assert.equal(ok.response.runtime.called_via, 'subprocess');
  assert.equal(ok.response.outcome, 'NOT_DETECTED');

  await assert.rejects(
    analyseLayer1(file, { env, timeoutMs: 5000, spawn: async () => { throw Object.assign(new Error('boom'), { stderr: 'python: no such module dfd' }); } }),
    /service unreachable \(ECONNREFUSED\).*subprocess failed \(python: no such module dfd\)/,
  );
  await assert.rejects(analyseLayer1(file, { env: { ...env, LAYER1_SUBPROCESS: 'off' }, timeoutMs: 5000 }), /subprocess fallback is disabled/);
});

test('schema rejects are errors that are not retried via the subprocess', async () => {
  const file = await tmpFile();
  let spawned = false;
  const spawn = async () => { spawned = true; return doc(); };
  const bad = [
    doc({ schema_version: 'layer1.infer/3' }),
    doc({ checkpoint_sha256: 'deadbeef' }),
    doc({ calibrated: false }),
    doc({}, { decision: 'maybe' }),
    doc({}, { logit: 'high' }),
    doc({}, { p_fake: 1.4 }),
    doc({ results: [] }),
    doc({}, { status: 'error', error: 'no frames decoded' }),
  ];
  for (const body of bad) {
    await assert.rejects(analyseLayer1(file, { env: { LAYER1_API_URL: 'http://svc/analyse' }, post: async () => body, spawn }), Layer1SchemaError);
  }
  assert.equal(spawned, false);
});

test('timeout is an error, not a silent fallback', async () => {
  const file = await tmpFile();
  const { server, url } = await mockService(() => {}); // never answers
  try {
    let spawned = false;
    await assert.rejects(
      analyseLayer1(file, { env: { LAYER1_API_URL: url }, timeoutMs: 200, spawn: async () => { spawned = true; return doc(); } }),
      /timed out after 200 ms/,
    );
    assert.equal(spawned, false);
  } finally {
    server.closeAllConnections?.();
    server.close();
  }
});

test('encoder build guard: silent on the reference build, warns (without blocking) on another', () => {
  assert.equal(encoderGuardWarning(REFERENCE_PROVENANCE), null);
  assert.equal(toAdapterResponse(doc()).runtime.encoder_matches_reference, true);
  assert.deepEqual(toAdapterResponse(doc()).warnings, []);

  const asus = { ...REFERENCE_PROVENANCE, ffmpeg: 'ffmpeg version 7.1.1-essentials_build-www.gyan.dev Copyright (c) 2000-2025', libx264: 'core 164 r3204 373697b' };
  const warning = encoderGuardWarning(asus);
  assert.match(warning, /Scores may shift by ~0\.39 logit on a different encoder build/);
  assert.ok(warning.includes('ffmpeg version 7.1.1-essentials_build-www.gyan.dev / libx264 core 164 r3204 373697b'));
  assert.ok(warning.includes(`${LAYER1_REFERENCE_BUILD.ffmpeg} / libx264 ${LAYER1_REFERENCE_BUILD.libx264}`));

  const mismatched = toAdapterResponse(doc({ provenance: asus }));
  assert.equal(mismatched.outcome, 'NOT_DETECTED'); // warn and continue
  assert.equal(mismatched.runtime.encoder_matches_reference, false);
  assert.equal(mismatched.warnings.length, 1);
  const finding = normalizeFinding({ engine_id: 'layer1_clip', execution_status: 'COMPLETED', response: mismatched });
  assert.match(finding.warnings[0], /encoder build/);
  // A missing libx264 (no provenance at all) also warns rather than passing silently.
  assert.match(encoderGuardWarning({}), /unknown/);
});

test('limitations are structured and state the closed-source result', () => {
  assert.ok(Array.isArray(LAYER1_LIMITATIONS) && LAYER1_LIMITATIONS.every((l) => typeof l === 'string'));
  const joined = LAYER1_LIMITATIONS.join(' ');
  for (const needle of [/0\.483/, /Wan 2\.6/, /weak evidence/i, /single training seed/i, /0\.28/, /0\.93/]) assert.match(joined, needle);
});

test('a failed Layer 1 run is INCONCLUSIVE with the reason, and no outcome is invented', () => {
  const report = buildReport({
    engines: [{ engine_id: 'layer1_clip', execution_status: 'FAILED', finding: 'Layer 1 service timed out after 115000 ms' }],
  });
  assert.equal(report.findings[0].outcome, 'INCONCLUSIVE');
  assert.match(report.findings[0].notes, /timed out/);
  assert.deepEqual(report.findings[0].limitations, []);
});

// Live checks run only when the real service is up (npm run layer1); otherwise they are skipped.
const LIVE_URL = process.env.LAYER1_TEST_URL || 'http://127.0.0.1:9300';
const live = await fetch(`${LIVE_URL}/health`, { signal: AbortSignal.timeout(1500) }).then((r) => r.json()).catch(() => null);

test('live service /health reports the frozen checkpoint and encoder build', { skip: !live && 'Layer 1 service is not running' }, () => {
  assert.equal(live.ready, true);
  assert.equal(live.checkpoint_sha256, LAYER1_FROZEN.checkpoint_sha256);
  assert.equal(live.checkpoint_sha256_matches_frozen, true);
  for (const key of ['model_version', 'ffmpeg', 'libx264', 'torch', 'open_clip']) assert.ok(live[key], key);
});
