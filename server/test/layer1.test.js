import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOpenSet,
  buildReport,
  normalizeFinding,
  OPEN_SET_PENDING_NOTE,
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
  assert.equal(finding.calibration, 'UNCALIBRATED');
  assert.equal(finding.raw_score, 0.91);
  assert.equal(finding.confidence, null);
});

test('Layer 1 (CLIP, under development) produces no output in reports or the pipeline', () => {
  for (const raw of [
    { engine_id: 'layer1_clip', execution_status: 'UNAVAILABLE' },
    layer1({ decision: 'FAKE', decision_confidence: 0.95, ood_score: 0.9, model_version: 'x' }),
  ]) {
    const report = buildReport({ engines: [raw] });
    assert.deepEqual(report.findings, []);
    assert.deepEqual(report.groups, []);
    assert.equal(report.summary.counts.total, 0);
    assert.ok(!JSON.stringify(report).includes('face.spatial.layer1"'));
    assert.equal(report.open_set.status, 'YET TO BE FINISHED');
    assert.equal(report.open_set.outcome, null);
  }
  assert.ok(!PIPELINE_STAGES.some((stage) => stage.key === 'layer1_clip'));
});

test('open-set status uses the configured threshold and is labelled uncalibrated', () => {
  const finding = normalizeFinding(layer1({ decision: 'REAL', ood_score: 0.8, model_version: 'x' }));
  assert.equal(buildOpenSet(finding, '0.5').status, 'UNFAMILIAR');
  assert.equal(buildOpenSet(finding, '0.9').status, 'FAMILIAR');
  const openSet = buildOpenSet(finding, '0.5');
  assert.equal(openSet.calibration, 'UNCALIBRATED');
  // Its own labelled state, never a DETECTED/NOT_DETECTED outcome.
  assert.equal(openSet.outcome, null);
  assert.equal(buildOpenSet(finding, '0.9').outcome, null);
  assert.ok(openSet.caution);
  assert.match(openSet.notes, /not been validated/);
  assert.equal(buildOpenSet(finding, '').status, 'UNKNOWN');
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

test('an uncalibrated UNFAMILIAR open-set state is not counted as a detection', () => {
  const report = buildReport({
    engines: [
      layer1({ decision: 'REAL', decision_confidence: 0.9, ood_score: 0.95, model_version: 'x' }),
      { engine_id: 'deepfakebench', execution_status: 'COMPLETED', response: { outcome: 'NOT_DETECTED' } },
    ],
  });
  // buildReport reads OOD_THRESHOLD from the environment; force a value via buildOpenSet instead.
  const openSet = buildOpenSet(
    normalizeFinding(layer1({ decision: 'REAL', decision_confidence: 0.9, ood_score: 0.95, model_version: 'x' })),
    '0.5',
  );
  assert.equal(openSet.status, 'UNFAMILIAR');
  assert.equal(openSet.outcome, null);
  assert.equal(report.summary.counts.detected, 0);
});

test('open-set without an ood_score is YET TO BE FINISHED and not a signal', () => {
  const report = buildReport({
    engines: [
      { engine_id: 'layer1_clip', execution_status: 'UNAVAILABLE' },
      { engine_id: 'deepfakebench', execution_status: 'COMPLETED', response: { outcome: 'NOT_DETECTED' } },
    ],
  });
  const openSet = report.open_set;
  assert.equal(openSet.status, 'YET TO BE FINISHED');
  assert.equal(openSet.notes, OPEN_SET_PENDING_NOTE);
  assert.equal(openSet.outcome, null);
  assert.equal(openSet.caution, null);
  assert.ok(!['FAMILIAR', 'UNFAMILIAR', 'UNKNOWN'].includes(openSet.status));
  // Not a signal: counts cover only the engine findings (Layer 1 produces none), and the line is unaffected.
  assert.deepEqual(report.summary.counts, { detected: 0, not_detected: 1, inconclusive: 0, total: 1 });
  assert.doesNotMatch(report.summary.coverage_note, /open-set/i);

  // Layer 1 ran but returned no ood_score: same pending state.
  const ranWithoutScore = normalizeFinding(layer1({ decision: 'REAL', decision_confidence: 0.9, model_version: 'x' }));
  assert.equal(buildOpenSet(ranWithoutScore, '0.5').status, 'YET TO BE FINISHED');
  // With a score but no threshold, UNKNOWN is kept.
  const withScore = normalizeFinding(layer1({ decision: 'REAL', ood_score: 0.3, model_version: 'x' }));
  assert.equal(buildOpenSet(withScore, '').status, 'UNKNOWN');
});
