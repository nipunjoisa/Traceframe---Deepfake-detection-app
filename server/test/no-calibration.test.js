// Calibration is not reported anywhere (owner decision, 24 Nov 2026): no field, badge, caution, headline wording, coverage
// note, limitation, raw-score label or evidence metric name in a report says "calibrated" or "uncalibrated".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport } from '../src/normalize.js';

const completed = (engine_id, response) => ({ engine_id, execution_status: 'COMPLETED', duration_ms: 1000, response });

test('a report built from every engine type carries no calibration wording or field', () => {
  const report = buildReport({
    metadata: { has_audio: true, has_face: true },
    engines: [
      completed('deepfakebench', { outcome: 'NOT_DETECTED', confidence: 0.9, score: 0.9, margin: 0.8, calibrated: true, evidence: [{ metric: 'mean_fake_probability_uncalibrated', value: 0.1 }] }),
      completed('deepfakebench_ucf', { outcome: 'DETECTED', confidence: 0.55, score: 0.55, margin: 0.1 }), // marginal
      completed('aasist', { outcome: 'NOT_DETECTED', p_fake: 0.1, evidence: [{ metric: 'spoof_probability_softmax_uncalibrated', value: 0.1 }] }),
      completed('syncnet', { outcome: 'NOT_DETECTED', confidence: 0.9, margin: 0.9 }),
      completed('aigvdet', { outcome: 'NOT_DETECTED', score: 0.1, margin: 0.8, evidence: [{ metric: 'rgb_branch_mean_fake_probability_uncalibrated', value: 0.1 }] }),
      completed('gemini_face', { outcome: 'NOT_DETECTED', p_fake: 0.2, margin: 0.6 }),
      { engine_id: 'nvidia_svd', execution_status: 'UNAVAILABLE', finding: 'Not configured: needs NVIDIA_API_KEY.' },
    ],
  });
  assert.equal(report.summary.line, 'No signals detected by the engines that ran');
  assert.ok(report.findings.every((f) => f.calibration === undefined && f.caution === null));
  assert.doesNotMatch(JSON.stringify(report), /calibrat/i);
  // the evidence metric keeps its meaning without the suffix
  assert.equal(report.findings.find((f) => f.engine_id === 'face.spatial.deepfakebench').evidence.items[0].metric, 'mean_fake_probability');
  // the marginal gate still applies; it is just not called "uncalibrated"
  assert.equal(report.findings.find((f) => f.engine_id === 'face.spatial.deepfakebench_ucf').inconclusive_reason, 'marginal');
});
