// Engines removed from the platform (C2PA, container metadata, Whisper, DeMamba): they cannot run, and rows on older stored jobs do not reach a report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport } from '../src/normalize.js';
import { ENGINE_REGISTRY } from '../src/registry.js';

const ran = { engine_id: 'aasist', execution_status: 'COMPLETED', response: { outcome: 'NOT_DETECTED', p_fake: 0.1 } };
const whisper = { engine_id: 'whisper', execution_status: 'COMPLETED', response: { text: 'words spoken in an old clip', language: 'en', segments: [{ start: 0, end: 1, text: 'words spoken in an old clip' }] } };

test('Whisper is no longer an engine', () => {
  assert.equal(ENGINE_REGISTRY.whisper, undefined);
});

test('an older job that has a Whisper row reports exactly as if it had never run, with no transcript', () => {
  const stored = { metadata: { has_audio: true } };
  const withRow = buildReport({ ...stored, engines: [ran, whisper] });
  const without = buildReport({ ...stored, engines: [ran] });
  assert.deepEqual(withRow.findings.map((f) => f.engine_id), without.findings.map((f) => f.engine_id));
  assert.deepEqual(withRow.summary, without.summary);
  assert.ok(!JSON.stringify(withRow).includes('words spoken'));
  assert.ok(!JSON.stringify(withRow).includes('whisper'));
});

test('DeMamba is no longer an engine: no registry entry, no pipeline stage, no status row, an old stored row is ignored', async () => {
  const { PIPELINE_STAGES } = await import('../src/analyzer.js');
  const { engineStatuses } = await import('../src/health.js');
  assert.equal(ENGINE_REGISTRY.demamba, undefined);
  assert.equal(PIPELINE_STAGES.some((s) => s.key === 'demamba'), false);
  assert.equal((await engineStatuses({ DEMAMBA_API_URL: 'http://127.0.0.1:1/x' })).some((e) => /demamba/i.test(e.id)), false);
  const stored = { metadata: { has_audio: true }, engines: [ran, { engine_id: 'demamba', execution_status: 'COMPLETED', response: { outcome: 'DETECTED', score: 0.99, confidence: 0.99, margin: 0.9, family: 'genvideo-100k' } }] };
  const report = buildReport(stored);
  assert.deepEqual(report.findings.map((f) => f.engine_id), buildReport({ ...stored, engines: [ran] }).findings.map((f) => f.engine_id));
  assert.ok(!JSON.stringify(report).toLowerCase().includes('demamba'));
});
