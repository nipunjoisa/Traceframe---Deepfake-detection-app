import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runEngines } from '../src/analyzer.js';
import { computePeaks, frameTimes } from '../src/media.js';
import { normalizeFinding } from '../src/normalize.js';

test('runEngines reports real per-engine states as engines settle', async () => {
  const events = [];
  await runEngines(
    [
      { name: 'ok', domain: 'd', technique: 't', run: async () => ({ execution_status: 'COMPLETED' }) },
      { name: 'off', domain: 'd', technique: 't', run: async () => ({ execution_status: 'UNAVAILABLE' }) },
      { name: 'skip', domain: 'd', technique: 't', run: async () => ({ execution_status: 'SKIPPED' }) },
      { name: 'boom', domain: 'd', technique: 't', run: async () => { throw new Error('x'); } },
    ],
    1000,
    (key, state) => events.push(`${key}:${state}`),
  );
  for (const name of ['ok', 'off', 'skip', 'boom']) assert.ok(events.includes(`${name}:running`));
  assert.ok(events.includes('ok:done'));
  assert.ok(events.includes('off:unavailable'));
  assert.ok(events.includes('skip:skipped'));
  assert.ok(events.includes('boom:failed'));
  assert.ok(events.indexOf('ok:running') < events.indexOf('ok:done'));
});

test('frame times come from DeepfakeBench when it ran, else evenly spaced without scores', () => {
  const withDfb = frameTimes({
    metadata: { duration_seconds: 10 },
    engines: [{ engine_id: 'deepfakebench', response: { frames: [{ time_s: 1.5, fake_probability: 0.7 }] } }],
  });
  assert.equal(withDfb.source, 'deepfakebench');
  assert.deepEqual(withDfb.frames, [{ index: 0, time_s: 1.5, fake_probability: 0.7 }]);

  const even = frameTimes({ metadata: { duration_seconds: 8 }, engines: [] });
  assert.equal(even.source, 'even');
  assert.equal(even.frames.length, 8);
  assert.ok(even.frames.every((f) => f.fake_probability === null));
  assert.equal(even.frames[0].time_s, 0.5);
});

test('waveform peaks are normalized maxima per bucket', () => {
  const samples = new Float32Array([0, 0.5, -1, 0.25, 0.1, -0.2, 0, 0]);
  assert.deepEqual(computePeaks(samples, 4), [0.5, 1, 0.2, 0]);
  assert.deepEqual(computePeaks(new Float32Array(0), 4), []);
});

test('per-frame scores are whitelisted into evidence', () => {
  const finding = normalizeFinding({
    engine_id: 'deepfakebench',
    execution_status: 'COMPLETED',
    response: { outcome: 'DETECTED', confidence: 0.8, frames: [{ frame: 3, time_s: 0.2, fake_probability: 0.9, debug: 'x' }] },
  });
  assert.deepEqual(finding.evidence.frames, [{ time_s: 0.2, fake_probability: 0.9 }]);
});
