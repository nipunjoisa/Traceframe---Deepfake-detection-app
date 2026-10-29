import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runEngines } from '../src/analyzer.js';
import { buildReport } from '../src/normalize.js';

test('runEngines records wall-clock time per engine, including failures and timeouts', async () => {
  const tasks = [
    { name: 'deepfakebench', domain: 'face', technique: 'face_manipulation', run: async () => { await new Promise((r) => setTimeout(r, 60)); return { engine_id: 'deepfakebench', execution_status: 'COMPLETED', response: { outcome: 'NOT_DETECTED' } }; } },
    { name: 'aasist', domain: 'audio', technique: 'synthetic_speech', run: async () => { throw new Error('boom'); } },
    { name: 'whisper', domain: 'transcription', technique: 'speech_transcription', timeoutMs: 50, run: () => new Promise(() => {}) },
  ];
  const results = await runEngines(tasks);
  assert.equal(results.length, 3);
  assert.ok(results[0].duration_ms >= 55, `ran ${results[0].duration_ms} ms`);
  assert.equal(results[1].execution_status, 'FAILED');
  assert.ok(Number.isInteger(results[1].duration_ms));
  assert.equal(results[2].execution_status, 'FAILED');
  assert.ok(results[2].duration_ms >= 45 && results[2].duration_ms < 2000);
});

test('findings expose what actually happened: execution status and duration', () => {
  const report = buildReport({
    engines: [
      { engine_id: 'deepfakebench', execution_status: 'COMPLETED', duration_ms: 4200, response: { outcome: 'NOT_DETECTED' } },
      { engine_id: 'aasist', execution_status: 'FAILED', duration_ms: 60001, finding: 'timed out' },
      { engine_id: 'syncnet', execution_status: 'UNAVAILABLE', duration_ms: 0 },
    ],
  });
  const byId = Object.fromEntries(report.findings.map((f) => [f.engine_id, f]));
  assert.deepEqual(byId['face.spatial.deepfakebench'].execution, { status: 'COMPLETED', duration_ms: 4200 });
  assert.deepEqual(byId['audio.frequency.aasist'].execution, { status: 'FAILED', duration_ms: 60001 });
  assert.equal(byId['av.temporal.syncnet'].execution.status, 'UNAVAILABLE');
  assert.equal(byId['audio.frequency.aasist'].outcome, 'INCONCLUSIVE');
});
