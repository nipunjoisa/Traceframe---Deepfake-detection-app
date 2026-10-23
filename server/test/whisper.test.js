import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, normalizeFinding, SUMMARY_LINES } from '../src/normalize.js';
import { remoteAdapter } from '../src/analyzer.js';

const transcribed = {
  engine_id: 'whisper',
  execution_status: 'COMPLETED',
  response: {
    model_version: 'faster-whisper-base',
    language: 'en',
    language_probability: 0.99,
    duration: 5.85,
    segments: [{ start: 0, end: 5.76, text: 'Flood waters reached the city center.', tokens: [1, 2] }],
    text: 'Flood waters reached the city center.',
    outcome: 'DETECTED',
    debug: { internal: true },
  },
};

test('Whisper is informational: TRANSCRIBED under Context, no detection outcome', () => {
  const finding = normalizeFinding(transcribed);
  assert.equal(finding.engine_id, 'context.semantic.whisper');
  assert.equal(finding.domain, 'Context');
  assert.equal(finding.informational, true);
  assert.equal(finding.status, 'TRANSCRIBED');
  assert.equal(finding.outcome, null);
  assert.equal(finding.caution, null);
  assert.equal(finding.evidence.transcript.text, 'Flood waters reached the city center.');
  assert.equal(finding.evidence.transcript.language, 'en');
});

test('transcript evidence is whitelisted', () => {
  const serialized = JSON.stringify(normalizeFinding(transcribed));
  assert.ok(!serialized.includes('tokens'));
  assert.ok(!serialized.includes('debug'));
});

test('Whisper service down is INCONCLUSIVE with a reason', async () => {
  process.env.TEST_WHISPER_DOWN_URL = 'http://127.0.0.1:9/transcribe';
  const raw = await remoteAdapter('TEST_WHISPER_DOWN_URL', 'whisper', 'transcription', 'speech_transcription', import.meta.filename);
  const finding = normalizeFinding(raw);
  assert.equal(finding.outcome, 'INCONCLUSIVE');
  assert.equal(finding.status, 'INCONCLUSIVE');
  assert.match(finding.notes, /unreachable/i);
});

test('Whisper is skipped when there is no audio stream', () => {
  const report = buildReport({ engines: [{ engine_id: 'whisper', execution_status: 'SKIPPED', finding: 'No audio stream' }] });
  assert.equal(report.findings.length, 0);
  assert.equal(report.skipped[0].engine_id, 'context.semantic.whisper');
});

test('transcription does not count toward the detection summary', () => {
  const report = buildReport({
    engines: [
      transcribed,
      { engine_id: 'deepfakebench', execution_status: 'COMPLETED', response: { outcome: 'NOT_DETECTED' } },
    ],
  });
  assert.equal(report.summary.counts.total, 1);
  assert.equal(report.summary.line, SUMMARY_LINES.NONE_UNCALIBRATED);
  assert.equal(report.groups.at(-1).domain, 'Context');
});
