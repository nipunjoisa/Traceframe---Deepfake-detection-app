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
  assert.equal(finding.calibration, 'UNCALIBRATED');
  assert.match(finding.notes, NOTE);
  assert.deepEqual(finding.provenance.validated_on, ['FaceForensics++ (c23)']);
  const metrics = Object.fromEntries(finding.evidence.items.map((i) => [i.metric, i.value]));
  assert.equal(metrics.frames_sampled, 31);
  assert.equal(metrics.min_frame_fake_probability, 0.2921);
  assert.equal(metrics.max_frame_fake_probability, 0.9568);
  // Per-frame scores are kept, but only their time and score.
  assert.deepEqual(finding.evidence.frames, [{ time_s: null, fake_probability: 0.29 }]);
});

test('no face found is OUT_OF_VALIDATED_RANGE and INCONCLUSIVE with the reason', () => {
  const finding = normalizeFinding(
    dfb({
      outcome: 'INCONCLUSIVE',
      applicability: 'OUT_OF_VALIDATED_RANGE',
      applicability_reason: 'a face was found in only 0 of 32 sampled frames',
      evidence: [{ metric: 'frames_sampled', value: 32 }, { metric: 'frames_with_face', value: 0 }],
    }),
  );
  assert.equal(finding.outcome, 'INCONCLUSIVE');
  assert.equal(finding.applicability, 'OUT_OF_VALIDATED_RANGE');
  assert.match(finding.notes, /0 of 32 sampled frames/);
});
