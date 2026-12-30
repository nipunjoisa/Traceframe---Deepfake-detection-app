import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOpenSet,
  buildReport,
  normalizeFinding,
  OPEN_SET_NOT_EVIDENCE,
  OPEN_SET_REPORTED,
  OPEN_SET_UNAVAILABLE,
  summarizeEvidence,
} from '../src/normalize.js';
import { PIPELINE_STAGES } from '../src/analyzer.js';

const layer1 = (response) => ({
  engine_id: 'layer1_clip',
  engine_version: 'external',
  execution_status: 'COMPLETED',
  response,
});

test('Layer 1 contract fields are mapped without inventing scores', () => {
  const finding = normalizeFinding(
    layer1({ decision: 'FAKE', decision_confidence: 0.91, ood_score: 1.7, model_version: 'l1-0.1' }),
  );
  assert.equal(finding.engine_id, 'face.spatial.layer1');
  assert.equal(finding.domain, 'Face');
  assert.equal(finding.technique, 'Spatial');
  assert.equal(finding.provenance.engine_version, 'l1-0.1');
  assert.equal(finding.ood_score, 1.7);
  // Uncalibrated: the decision is reported, the score is shown only as a raw score.
  assert.equal(finding.outcome, 'DETECTED');
  assert.equal(finding.calibration, undefined); // calibration is no longer reported
  assert.equal(finding.raw_score, 0.91);
  assert.equal(finding.confidence, null);
});

test('Layer 1 unavailable is an INCONCLUSIVE finding with a reason, never NOT_DETECTED', () => {
  const report = buildReport({ engines: [{ engine_id: 'layer1_clip', execution_status: 'UNAVAILABLE' }] });
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].engine_id, 'face.spatial.layer1');
  assert.equal(report.findings[0].outcome, 'INCONCLUSIVE');
  assert.match(report.findings[0].notes, /not configured/i);
  assert.equal(report.open_set.status, OPEN_SET_UNAVAILABLE);
  assert.equal(report.open_set.outcome, null);
  assert.ok(PIPELINE_STAGES.some((stage) => stage.key === 'layer1_clip'));
});

test('open-set card reports the raw unseen-content score and never interprets it', () => {
  const finding = normalizeFinding(layer1({ decision: 'REAL', ood_score: 1344.02, model_version: 'x' }));
  for (const threshold of ['', '0.5', '5000']) {
    const openSet = buildOpenSet(finding, threshold);
    // No FAMILIAR/UNFAMILIAR state at any threshold; its own labelled state, never a detection outcome.
    assert.equal(openSet.status, OPEN_SET_REPORTED);
    assert.equal(openSet.outcome, null);
    assert.equal(openSet.raw_score, 1344.02);
    assert.equal(openSet.confidence, null);
    assert.equal(openSet.calibration, undefined); // calibration is no longer reported
    assert.ok(openSet.notes.includes(OPEN_SET_NOT_EVIDENCE));
    assert.match(openSet.notes, /dataset identity rather than generator novelty/);
    assert.match(openSet.notes, /must not be read as evidence of an unseen generator/);
    assert.doesNotMatch(openSet.notes, /YET TO BE FINISHED|awaiting/i);
  }
  assert.match(buildOpenSet(finding, '5000').notes, /OOD_THRESHOLD is set in the environment but is ignored/);
  assert.doesNotMatch(buildOpenSet(finding, '').notes, /OOD_THRESHOLD/);
});

test('raw third-party evidence is whitelisted, not passed through', () => {
  const items = summarizeEvidence([
    { metric: 'blink_rate', value: 0.2, secret: 'drop me', nested: { a: 1 } },
    'not an object',
    { heatmap: 'x'.repeat(10000) },
  ]);
  assert.deepEqual(items, [{ metric: 'blink_rate', value: 0.2 }]);

  const finding = normalizeFinding(layer1({ decision: 'FAKE', raw_logits: [1, 2, 3], evidence: [{ label: 'x', extra: 1 }] }));
  const serialized = JSON.stringify(finding);
  assert.ok(!serialized.includes('raw_logits'));
  assert.ok(!serialized.includes('extra'));
});

test('the unseen-content score never changes outcomes, counts or the summary line', () => {
  const engines = (ood) => [
    layer1({ decision: 'REAL', decision_confidence: 0.9, ood_score: ood, model_version: 'x' }),
    { engine_id: 'deepfakebench', execution_status: 'COMPLETED', response: { outcome: 'NOT_DETECTED' } },
  ];
  const low = buildReport({ engines: engines(10) });
  const high = buildReport({ engines: engines(99999) });
  assert.deepEqual(low.summary, high.summary);
  assert.equal(high.summary.counts.detected, 0);
  assert.equal(high.open_set.outcome, null);
  assert.ok(!/unfamiliar/i.test(JSON.stringify(high.summary)));
});

test('open-set card says plainly when Layer 1 returned no score', () => {
  const report = buildReport({
    engines: [
      { engine_id: 'layer1_clip', execution_status: 'FAILED', finding: 'Layer 1 service timed out' },
      { engine_id: 'deepfakebench', execution_status: 'COMPLETED', response: { outcome: 'NOT_DETECTED' } },
    ],
  });
  assert.equal(report.open_set.status, OPEN_SET_UNAVAILABLE);
  assert.equal(report.open_set.raw_score, null);
  assert.equal(report.open_set.outcome, null);
  assert.doesNotMatch(report.open_set.notes, /YET TO BE FINISHED/);
  // The failed engine counts only as INCONCLUSIVE; the open-set state is not counted.
  assert.deepEqual(report.summary.counts, { detected: 0, not_detected: 1, inconclusive: 1, total: 2 });
  assert.doesNotMatch(report.summary.coverage_note, /open-set/i);
});
