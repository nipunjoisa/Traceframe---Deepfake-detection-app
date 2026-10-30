import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, normalizeFinding } from '../src/normalize.js';

const aasist = (response) => ({ engine_id: 'aasist', execution_status: 'COMPLETED', response });
const VALIDATION_NOTE = /Validated only on ASVspoof2019 LA; real-world audio is outside the validated range\./;

test('AASIST spoof read is DETECTED, UNCALIBRATED, with the validation note', () => {
  const finding = normalizeFinding(
    aasist({ outcome: 'DETECTED', confidence: 1.0, model_version: 'AASIST', applicability: 'APPLICABLE' }),
  );
  assert.equal(finding.engine_id, 'audio.frequency.aasist');
  assert.equal(finding.domain, 'Audio');
  assert.equal(finding.outcome, 'DETECTED');
  assert.equal(finding.calibration, 'UNCALIBRATED');
  assert.equal(finding.confidence, null);
  assert.equal(finding.raw_score, 1.0);
  assert.match(finding.notes, VALIDATION_NOTE);
  assert.deepEqual(finding.provenance.validated_on, ['ASVspoof2019 LA']);
});

test('short AASIST clip is OUT_OF_VALIDATED_RANGE and INCONCLUSIVE, with the reason', () => {
  const finding = normalizeFinding(
    aasist({
      outcome: 'NOT_DETECTED',
      confidence: 0.98,
      applicability: 'OUT_OF_VALIDATED_RANGE',
      applicability_reason: "clip is 3.40 s, shorter than the model's 4.04 s input window",
    }),
  );
  assert.equal(finding.outcome, 'INCONCLUSIVE');
  assert.equal(finding.applicability, 'OUT_OF_VALIDATED_RANGE');
  assert.match(finding.notes, /3\.40 s, shorter than/);
  assert.match(finding.notes, VALIDATION_NOTE);
});

test('a marginal AASIST read is reported as read, UNCALIBRATED, not gated', () => {
  const finding = normalizeFinding(aasist({ outcome: 'DETECTED', confidence: 0.5767, applicability: 'APPLICABLE' }));
  assert.equal(finding.outcome, 'DETECTED');
  assert.equal(finding.calibration, 'UNCALIBRATED');
  assert.ok(finding.caution);
});

test('AASIST not configured or skipped carries no validation note', () => {
  const unavailable = normalizeFinding({ engine_id: 'aasist', execution_status: 'UNAVAILABLE' });
  assert.equal(unavailable.outcome, 'INCONCLUSIVE');
  assert.doesNotMatch(unavailable.notes, VALIDATION_NOTE);
  const report = buildReport({ engines: [{ engine_id: 'aasist', execution_status: 'SKIPPED', finding: 'No audio stream' }] });
  assert.equal(report.skipped[0].engine_id, 'audio.frequency.aasist');
});
