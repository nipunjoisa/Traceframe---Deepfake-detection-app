import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engineTimeoutMs, runEngines } from '../src/analyzer.js';
import { normalizeFinding } from '../src/normalize.js';

test('each engine has its own default timeout; DeepFakeBench is longer than AASIST', () => {
  assert.ok(engineTimeoutMs('deepfakebench', {}) > engineTimeoutMs('aasist', {}));
  assert.equal(engineTimeoutMs('aasist', {}), 60000);
  assert.equal(engineTimeoutMs('deepfakebench', {}), 180000);
});

test('per-engine env overrides the default; ENGINE_TIMEOUT_MS covers engines without one', () => {
  assert.equal(engineTimeoutMs('deepfakebench', { DEEPFAKEBENCH_TIMEOUT_MS: '240000', ENGINE_TIMEOUT_MS: '5000' }), 240000);
  assert.equal(engineTimeoutMs('aasist', { ENGINE_TIMEOUT_MS: '5000' }), 60000);
  assert.equal(engineTimeoutMs('video_diagnostics', { ENGINE_TIMEOUT_MS: '5000' }), 5000);
  assert.equal(engineTimeoutMs('video_diagnostics', {}), 120000);
});

test('runEngines applies each task its own timeout', async () => {
  const slow = (ms) => () => new Promise((resolve) => setTimeout(() => resolve({ execution_status: 'COMPLETED' }), ms));
  const engines = await runEngines(
    [
      { name: 'patient', domain: 'd', technique: 't', timeoutMs: 200, run: slow(60) },
      { name: 'hasty', domain: 'd', technique: 't', timeoutMs: 20, run: slow(60) },
    ],
    1000,
  );
  assert.deepEqual(engines.map((e) => e.execution_status), ['COMPLETED', 'FAILED']);
  assert.match(engines[1].finding, /hasty timed out after 20 ms/);
});

test('truncated audio analysis says "analysed first N seconds only"', () => {
  const finding = normalizeFinding({
    engine_id: 'aasist',
    execution_status: 'COMPLETED',
    analysed_first_seconds: 10,
    media_duration_seconds: 33,
    response: { outcome: 'NOT_DETECTED', confidence: 0.9, applicability: 'APPLICABLE' },
  });
  assert.match(finding.notes, /Analysed first 10 seconds only \(media is 33 s\)\./);
  assert.deepEqual(finding.analysis_window, { first_seconds: 10, media_seconds: 33 });
  const untruncated = normalizeFinding({ engine_id: 'aasist', execution_status: 'COMPLETED', response: { outcome: 'NOT_DETECTED' } });
  assert.equal(untruncated.analysis_window, null);
  const notRun = normalizeFinding({ engine_id: 'syncnet', execution_status: 'UNAVAILABLE', analysed_first_seconds: 10 });
  assert.equal(notRun.analysis_window, null);
  assert.doesNotMatch(notRun.notes, /Analysed first/);
});
