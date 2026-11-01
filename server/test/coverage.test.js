import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, DETECTED_LINE, SUMMARY_LINES } from '../src/normalize.js';

// Raw engine results as the analyzer stores them, shaped like the three demo clips.
const run = (engine_id, response) => ({ engine_id, execution_status: 'COMPLETED', response });
const verdict = (outcome, confidence = 0.95) => ({ outcome, confidence, finding: 'x' });
const noFace = { outcome: 'INCONCLUSIVE', applicability: 'NOT_APPLICABLE', applicability_reason: 'a face was found in only 0 of 32 sampled frames' };
const layer1 = (outcome) => run('layer1_clip', { outcome, finding: 'x', raw_score: 0.15, decision_confidence: 0.85, margin: 1 });
const unconfigured = (engine_id) => ({ engine_id, execution_status: 'UNAVAILABLE' });
const DFB = ['deepfakebench', 'deepfakebench_effnb4', 'deepfakebench_ucf', 'deepfakebench_spsl'];
const common = [
  run('metadata_forensics', { outcome: 'INCONCLUSIVE', inconclusive_reason: 'anomalies', finding: 'anomalies' }),
  run('c2pa', { outcome: 'INCONCLUSIVE', inconclusive_reason: 'absent', finding: 'none' }),
  unconfigured('syncnet'),
];

const clip1 = () => buildReport({
  metadata: { has_audio: true },
  engines: [layer1('NOT_DETECTED'), ...DFB.map((n) => run(n, verdict('NOT_DETECTED'))), run('aasist', verdict('NOT_DETECTED')), ...common],
});
const clip2 = () => buildReport({
  metadata: { has_audio: true },
  engines: [layer1('NOT_DETECTED'), run('deepfakebench', verdict('DETECTED')), run('deepfakebench_effnb4', verdict('NOT_DETECTED')), run('deepfakebench_ucf', verdict('DETECTED')), run('deepfakebench_spsl', verdict('DETECTED')), run('aasist', verdict('DETECTED')), ...common],
});
const clip3 = () => buildReport({
  metadata: { has_audio: true },
  engines: [layer1('NOT_DETECTED'), ...DFB.map((n) => run(n, noFace)), run('aasist', verdict('DETECTED')), ...common],
});

test('clip 1 (face + audio, all verdicts): headline unchanged', () => {
  const { summary } = clip1();
  assert.equal(summary.line, SUMMARY_LINES.NONE_UNCALIBRATED);
  assert.deepEqual(summary.modalities, { face: true, audio: true });
  assert.equal(summary.not_applicable, 0);
  // SyncNet is not configured but applies (face and audio present): one real gap among 7 applicable engines.
  assert.deepEqual(summary.counts, { detected: 0, not_detected: 6, inconclusive: 1, total: 7 });
});

test('clip 2 (face + audio, mixed): signals in two domains', () => {
  const { summary } = clip2();
  // Domains, not engines: three DeepFakeBench models and AASIST detected, but the headline counts two domains.
  assert.equal(summary.line, 'Signals detected in two domains (face-visual, audio); Layer 1 and one DeepFakeBench model did not detect \u2014 see disagreement notice');
  assert.doesNotMatch(summary.line, /independent/i);
  assert.equal(summary.counts.detected, 4);
});

test('clip 3 (audio only, no face): not "insufficient coverage" when AASIST returned a verdict', () => {
  const report = clip3();
  const { summary } = report;
  assert.notEqual(summary.line, SUMMARY_LINES.INSUFFICIENT);
  assert.equal(summary.line, 'Signals detected in one domain (audio); Layer 1 did not detect');
  assert.match(summary.line, DETECTED_LINE);
  assert.deepEqual(summary.modalities, { face: false, audio: true });
  assert.equal(summary.mostly_inconclusive, false);
  // 4 face detectors + SyncNet (needs a face) are not applicable, not gaps; Layer 1 and AASIST count.
  assert.equal(summary.not_applicable, 5);
  assert.deepEqual(summary.counts, { detected: 1, not_detected: 1, inconclusive: 0, total: 2 });
  assert.match(summary.coverage_note, /no face track was found, so 5 engine\(s\) that need it are not applicable and are not counted as gaps/);
  // The face engines are still itemised, each INCONCLUSIVE with its reason; nothing is hidden.
  const face = report.findings.filter((f) => DFB.length && f.engine_id.includes('deepfakebench'));
  assert.equal(face.length, 4);
  for (const f of face) {
    assert.equal(f.outcome, 'INCONCLUSIVE');
    assert.equal(f.inconclusive_reason, 'not_applicable');
  }
});

test('a clip with no audio track does not count audio engines as gaps', () => {
  const { summary } = buildReport({
    metadata: { has_audio: false },
    engines: [layer1('NOT_DETECTED'), ...DFB.map((n) => run(n, verdict('NOT_DETECTED'))), { engine_id: 'aasist', execution_status: 'SKIPPED', finding: 'No audio stream' }, unconfigured('syncnet')],
  });
  assert.deepEqual(summary.modalities, { face: true, audio: false });
  assert.equal(summary.counts.total, 5); // SyncNet needs audio: not applicable
  assert.equal(summary.line, SUMMARY_LINES.NONE_UNCALIBRATED);
});

test('real gaps still count: face present but every engine failed is insufficient coverage', () => {
  const { summary } = buildReport({
    metadata: { has_audio: true },
    engines: [layer1('NOT_DETECTED'), ...DFB.map((n) => unconfigured(n)), run('aasist', { outcome: 'INCONCLUSIVE', applicability: 'OUT_OF_VALIDATED_RANGE', applicability_reason: 'short' }), unconfigured('syncnet')],
  });
  assert.equal(summary.modalities.face, null); // cannot tell: no face detector ran
  assert.equal(summary.line, SUMMARY_LINES.INSUFFICIENT);
});
