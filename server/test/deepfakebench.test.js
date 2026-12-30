import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeFinding } from '../src/normalize.js';

const dfb = (response) => ({ engine_id: 'deepfakebench', execution_status: 'COMPLETED', response });
const NOTE = /Trained on FaceForensics\+\+; real-world video is outside the validated range\./;

test('DeepfakeBench result is face.spatial.deepfakebench, UNCALIBRATED, with the validation note', () => {
  const finding = normalizeFinding(
    dfb({
      outcome: 'DETECTED',
      confidence: 0.7215,
      score: 0.7215,
      applicability: 'APPLICABLE',
      model_version: 'DeepfakeBench Xception',
      evidence: [
        { metric: 'frames_sampled', value: 31 },
        { metric: 'frames_with_face', value: 24 },
        { metric: 'min_frame_fake_probability', value: 0.2921 },
        { metric: 'max_frame_fake_probability', value: 0.9568 },
      ],
      frames: [{ frame: 0, fake_probability: 0.29 }],
    }),
  );
  assert.equal(finding.engine_id, 'face.spatial.deepfakebench');
  assert.equal(finding.outcome, 'DETECTED');
  assert.equal(finding.calibration, undefined); // calibration is no longer reported
  assert.match(finding.notes, NOTE);
  assert.deepEqual(finding.provenance.validated_on, ['FaceForensics++ (c23)']);
  const metrics = Object.fromEntries(finding.evidence.items.map((i) => [i.metric, i.value]));
  assert.equal(metrics.frames_sampled, 31);
  assert.equal(metrics.min_frame_fake_probability, 0.2921);
  assert.equal(metrics.max_frame_fake_probability, 0.9568);
  // Per-frame scores are kept, but only their time and score.
  assert.deepEqual(finding.evidence.frames, [{ time_s: null, fake_probability: 0.29 }]);
});

test('no face found is NOT_APPLICABLE and INCONCLUSIVE with the reason, for new and older service output', () => {
  for (const applicability of ['NOT_APPLICABLE', 'OUT_OF_VALIDATED_RANGE']) {
    const finding = normalizeFinding(
      dfb({
        outcome: 'INCONCLUSIVE',
        applicability,
        applicability_reason: 'a face was found in only 0 of 32 sampled frames',
        evidence: [{ metric: 'frames_sampled', value: 32 }, { metric: 'frames_with_face', value: 0 }],
      }),
    );
    assert.equal(finding.outcome, 'INCONCLUSIVE');
    assert.equal(finding.applicability, 'NOT_APPLICABLE');
    assert.equal(finding.inconclusive_reason, 'not_applicable');
    assert.match(finding.notes, /Not applicable to this clip.*0 of 32 sampled frames/);
  }
});
