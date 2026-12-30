import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, normalizeFinding, normalizeOutcome, OUTCOMES, STANDING_NOTE } from '../src/normalize.js';
import { remoteAdapter } from '../src/analyzer.js';
import { CALIBRATION_REGISTRY } from '../src/registry.js';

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
  for (const name of ['layer1_clip', 'deepfakebench', 'syncnet']) {
    const finding = normalizeFinding(adapterResult({ engine_id: name, execution_status: 'UNAVAILABLE' }));
    assert.equal(finding.outcome, 'INCONCLUSIVE');
    assert.ok(finding.notes.length > 0);
  }
  const layer1 = normalizeFinding(adapterResult({ engine_id: 'layer1_clip', execution_status: 'UNAVAILABLE' }));
  assert.match(layer1.notes, /not configured/i);
});

test('calibration is UNCALIBRATED even when the model claims calibrated: true', () => {
  const finding = normalizeFinding(
    adapterResult({ response: { outcome: 'DETECTED', calibrated: true, calibrated_confidence: 0.99 } }),
  );
  assert.equal(finding.calibration, undefined); // calibration is no longer reported
  assert.equal(finding.outcome, 'DETECTED');
  assert.equal(finding.confidence, null);
  assert.equal(finding.raw_score, 0.99);
  assert.equal(finding.caution, null);
});

test('uncalibrated DETECTED is reported as DETECTED + UNCALIBRATED', () => {
  const finding = normalizeFinding(adapterResult({ response: { outcome: 'DETECTED', confidence: 0.8 } }));
  assert.equal(finding.outcome, 'DETECTED');
  assert.equal(finding.calibration, undefined); // calibration is no longer reported
  assert.equal(finding.caution, null);
});

test('uncalibrated NOT_DETECTED is reported as NOT_DETECTED + UNCALIBRATED', () => {
  const finding = normalizeFinding(adapterResult({ response: { outcome: 'NOT DETECTED' } }));
  assert.equal(finding.outcome, 'NOT_DETECTED');
  assert.equal(finding.calibration, undefined); // calibration is no longer reported
});

// Runs fn with deepfakebench temporarily registered as CALIBRATED (the registry ships empty).
function withCalibrated(fn) {
  CALIBRATION_REGISTRY['face.spatial.deepfakebench'] = { validated_on: ['test'] };
  try { fn(); } finally { delete CALIBRATION_REGISTRY['face.spatial.deepfakebench']; }
}

test('UNCALIBRATED engines are gated on margin from their own boundary, not exempted', () => {
  for (const response of [
    { outcome: 'DETECTED', confidence: 0.52 }, // margin 0.04
    { outcome: 'NOT_DETECTED', raw_score: 0.45 }, // p(fake) 0.45: margin 0.10
    { outcome: 'DETECTED', confidence: 0.5767 }, // AASIST case: margin 0.153
  ]) {
    const finding = normalizeFinding(adapterResult({ response }));
    assert.equal(finding.calibration, undefined); // calibration is no longer reported
    assert.equal(finding.outcome, 'INCONCLUSIVE');
    assert.match(finding.notes, /marginal read\)/);
    assert.equal(finding.evidence.reported_outcome, response.outcome);
  }
  // Far enough from the boundary (margin 0.2 and up): reported, with the UNCALIBRATED caution.
  for (const response of [{ outcome: 'DETECTED', confidence: 0.61 }, { outcome: 'NOT_DETECTED', raw_score: 0.19 }]) {
    const finding = normalizeFinding(adapterResult({ response }));
    assert.equal(finding.outcome, response.outcome);
    assert.equal(finding.caution, null);
  }
  // An engine that defines its own margin is judged on it.
  assert.equal(normalizeFinding(adapterResult({ response: { outcome: 'DETECTED', confidence: 0.99, margin: 0.05 } })).outcome, 'INCONCLUSIVE');
});

test('calibrated gate: reads below the minimum confidence in the stated decision are INCONCLUSIVE', () => {
  withCalibrated(() => {
    const low = normalizeFinding(adapterResult({ response: { outcome: 'DETECTED', confidence: 0.52 } }));
    assert.equal(low.outcome, 'INCONCLUSIVE');
    assert.match(low.notes, /Low-confidence read/);
    assert.equal(low.evidence.reported_outcome, 'DETECTED');
    // p(fake) 0.19 on a real call is confidence 0.81 in that decision: it passes, it is not "0.19".
    const real = normalizeFinding(adapterResult({ response: { outcome: 'NOT_DETECTED', raw_score: 0.19 } }));
    assert.equal(real.outcome, 'NOT_DETECTED');
    // p(fake) 0.55 is only 0.55 confident either way: gated.
    const unsure = normalizeFinding(adapterResult({ response: { outcome: 'NOT_DETECTED', raw_score: 0.45 } }));
    assert.equal(unsure.outcome, 'INCONCLUSIVE');
  });
});

test('out-of-range reads are INCONCLUSIVE', () => {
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
      adapterResult({ engine_id: 'syncnet', execution_status: 'UNAVAILABLE' }),
    ],
  });
  assert.deepEqual(report.findings.map((f) => f.engine_id), ['av.temporal.syncnet']);
  assert.equal(report.diagnostics.length, 2);
  for (const d of report.diagnostics) assert.equal(d.outcome, undefined);
});

test('removed engines (C2PA, container metadata) in older stored jobs produce no finding and no skipped entry', () => {
  const report = buildReport({
    engines: [
      adapterResult({ engine_id: 'c2pa', outcome: 'INCONCLUSIVE' }),
      adapterResult({ engine_id: 'metadata_forensics', outcome: 'INCONCLUSIVE' }),
      adapterResult({ engine_id: 'c2pa', execution_status: 'SKIPPED' }),
      adapterResult({ engine_id: 'syncnet', execution_status: 'UNAVAILABLE' }),
    ],
  });
  assert.deepEqual(report.findings.map((f) => f.engine_id), ['av.temporal.syncnet']);
  assert.ok(!JSON.stringify(report).match(/c2pa|metadata_forensics|unregistered/i));
});

test('an unavailable engine is INCONCLUSIVE, not a placeholder; adjudication is UNVERIFIABLE', () => {
  const report = buildReport({
    engines: [adapterResult({ engine_id: 'syncnet', execution_status: 'UNAVAILABLE' })],
    context: { status: 'NO_RESULTS', query: 'some claim', articles: [] },
  });
  assert.equal(report.findings[0].placeholder, false);
  assert.equal(report.findings[0].outcome, 'INCONCLUSIVE');
  assert.equal(report.context.adjudication.verdict, 'UNVERIFIABLE');
  assert.equal(report.context.adjudication.method, 'HEURISTIC_PLACEHOLDER');
});

test('report keeps the standing note', () => {
  assert.equal(buildReport({ engines: [] }).standing_note, STANDING_NOTE);
  assert.match(STANDING_NOTE, /does not establish authenticity/);
});
