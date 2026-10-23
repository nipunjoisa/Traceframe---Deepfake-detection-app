import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, normalizeFinding, normalizeOutcome, OUTCOMES, STANDING_NOTE } from '../src/normalize.js';
import { remoteAdapter } from '../src/analyzer.js';

const adapterResult = (overrides = {}) => ({
  engine_id: 'deepfakebench',
  engine_version: 'external',
  domain: 'face',
  technique: 'face_manipulation',
  execution_status: 'COMPLETED',
  finding: '',
  ...overrides,
});

test('outcomes use the exact design-doc spelling', () => {
  assert.deepEqual(OUTCOMES, ['DETECTED', 'NOT_DETECTED', 'INCONCLUSIVE']);
  assert.equal(normalizeOutcome('NOT DETECTED'), 'NOT_DETECTED');
  assert.equal(normalizeOutcome('not-detected'), 'NOT_DETECTED');
  assert.equal(normalizeOutcome('maybe'), null);
});

test('no finding ever reports the old "NOT DETECTED" spelling', () => {
  const report = buildReport({
    engines: [adapterResult({ response: { outcome: 'NOT DETECTED', calibrated: true } })],
  });
  for (const finding of report.findings) assert.ok(OUTCOMES.includes(finding.outcome));
});

test('unreachable engine yields INCONCLUSIVE with a reason', async () => {
  process.env.TEST_UNREACHABLE_URL = 'http://127.0.0.1:9/nothing-listens-here';
  const raw = await remoteAdapter('TEST_UNREACHABLE_URL', 'deepfakebench', 'face', 'face_manipulation', import.meta.filename);
  const finding = normalizeFinding(raw);
  assert.equal(finding.outcome, 'INCONCLUSIVE');
  assert.match(finding.notes, /unreachable/i);
});

test('unconfigured engines are INCONCLUSIVE, never NOT_DETECTED', () => {
  for (const name of ['layer1_clip', 'deepfakebench', 'c2pa']) {
    const finding = normalizeFinding(adapterResult({ engine_id: name, execution_status: 'UNAVAILABLE' }));
    assert.equal(finding.outcome, 'INCONCLUSIVE');
    assert.ok(finding.notes.length > 0);
  }
  const layer1 = normalizeFinding(adapterResult({ engine_id: 'layer1_clip', execution_status: 'UNAVAILABLE' }));
  assert.match(layer1.notes, /awaiting trained checkpoint/i);
});

test('calibration is UNCALIBRATED even when the model claims calibrated: true', () => {
  const finding = normalizeFinding(
    adapterResult({ response: { outcome: 'DETECTED', calibrated: true, calibrated_confidence: 0.99 } }),
  );
  assert.equal(finding.calibration, 'UNCALIBRATED');
  assert.equal(finding.outcome, 'DETECTED');
  assert.equal(finding.confidence, null);
  assert.equal(finding.raw_score, 0.99);
  assert.match(finding.caution, /Uncalibrated/);
});

test('uncalibrated DETECTED is reported as DETECTED + UNCALIBRATED', () => {
  const finding = normalizeFinding(adapterResult({ response: { outcome: 'DETECTED', confidence: 0.8 } }));
  assert.equal(finding.outcome, 'DETECTED');
  assert.equal(finding.calibration, 'UNCALIBRATED');
  assert.ok(finding.caution);
});

test('uncalibrated NOT_DETECTED is reported as NOT_DETECTED + UNCALIBRATED', () => {
  const finding = normalizeFinding(adapterResult({ response: { outcome: 'NOT DETECTED' } }));
  assert.equal(finding.outcome, 'NOT_DETECTED');
  assert.equal(finding.calibration, 'UNCALIBRATED');
});

test('low-confidence and out-of-range reads are INCONCLUSIVE', () => {
  const low = normalizeFinding(adapterResult({ response: { outcome: 'DETECTED', confidence: 0.52 } }));
  assert.equal(low.outcome, 'INCONCLUSIVE');
  assert.match(low.notes, /Low-confidence read/);
  assert.equal(low.evidence.reported_outcome, 'DETECTED');

  const outOfRange = normalizeFinding(adapterResult({ response: { outcome: 'DETECTED', score: 7 } }));
  assert.equal(outOfRange.outcome, 'INCONCLUSIVE');
  assert.equal(outOfRange.applicability, 'OUT_OF_VALIDATED_RANGE');
});

test('engines that did not run carry no uncalibrated caution', () => {
  const finding = normalizeFinding(adapterResult({ execution_status: 'UNAVAILABLE' }));
  assert.equal(finding.caution, null);
  assert.equal(finding.raw_score, null);
});

test('out-of-validated-range input is INCONCLUSIVE', () => {
  const finding = normalizeFinding(
    adapterResult({ response: { outcome: 'NOT_DETECTED', applicability: 'OUT_OF_VALIDATED_RANGE' } }),
  );
  assert.equal(finding.outcome, 'INCONCLUSIVE');
  assert.equal(finding.applicability, 'OUT_OF_VALIDATED_RANGE');
});

test('media diagnostics are excluded from findings', () => {
  const report = buildReport({
    engines: [
      adapterResult({ engine_id: 'video_diagnostics', outcome: 'INCONCLUSIVE' }),
      adapterResult({ engine_id: 'audio_diagnostics', outcome: 'INCONCLUSIVE' }),
      adapterResult({ engine_id: 'c2pa', execution_status: 'UNAVAILABLE' }),
    ],
  });
  assert.deepEqual(report.findings.map((f) => f.engine_id), ['provenance.semantic.c2pa']);
  assert.equal(report.diagnostics.length, 2);
  for (const d of report.diagnostics) assert.equal(d.outcome, undefined);
});

test('placeholders are labelled and adjudication is UNVERIFIABLE', () => {
  const report = buildReport({
    engines: [adapterResult({ engine_id: 'c2pa', execution_status: 'UNAVAILABLE' })],
    context: { status: 'NO_RESULTS', query: 'some claim', articles: [] },
  });
  assert.equal(report.findings[0].placeholder, true);
  assert.match(report.findings[0].notes, /^PLACEHOLDER/);
  assert.equal(report.context.adjudication.verdict, 'UNVERIFIABLE');
  assert.equal(report.context.adjudication.method, 'HEURISTIC_PLACEHOLDER');
});

test('report keeps the standing note', () => {
  assert.equal(buildReport({ engines: [] }).standing_note, STANDING_NOTE);
  assert.match(STANDING_NOTE, /does not establish authenticity/);
});
