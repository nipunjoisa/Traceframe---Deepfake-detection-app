// Engines removed from the platform: they cannot run, and rows on older stored jobs do not reach a report.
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
