import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, normalizeFinding } from '../src/normalize.js';
import { SYNCNET_LIMITATIONS } from '../src/registry.js';

const syncnet = (response) => ({ engine_id: 'syncnet', execution_status: 'COMPLETED', response });
const ok = (over) => ({ applicability: 'APPLICABLE', model_version: 'SyncNet syncnet_v2', evidence: [{ metric: 'observed AV offset (frames at 25 fps)', value: 0 }], ...over });

test('in sync is NOT_DETECTED, UNCALIBRATED, on the AV domain, with its limitations and licence line', () => {
  const f = normalizeFinding(syncnet(ok({ outcome: 'NOT_DETECTED', margin: 1, finding: 'Audio and lips agree within 0 frame(s).' })));
  assert.equal(f.engine_id, 'av.temporal.syncnet');
  assert.equal(f.domain, 'AV');
  assert.equal(f.outcome, 'NOT_DETECTED');
  assert.equal(f.calibration, undefined); // calibration is no longer reported
  assert.equal(f.caution, null);
  assert.equal(f.confidence, null);
  assert.match(f.limitations[0], /Wav2Lip.*SyncNet expert discriminator.*NOT_DETECTED is not reassurance/);
  assert.ok(f.limitations.some((l) => /research-use only/.test(l)), 'licence is on the card');
  assert.ok(f.limitations.some((l) => /Dubbing, translation, re-encoding/.test(l)));
  assert.ok(f.limitations.some((l) => /fully generated scenes whose audio was synthesised in sync/.test(l)));
  assert.ok(f.evidence.items.some((e) => /AV offset/.test(e.metric)));
  assert.equal(f.limitations.length, SYNCNET_LIMITATIONS.length);
});

test('a clear offset is DETECTED; a marginal margin is gated INCONCLUSIVE by the uncalibrated margin gate', () => {
  assert.equal(normalizeFinding(syncnet(ok({ outcome: 'DETECTED', margin: 0.5, finding: 'offset 5 frames' }))).outcome, 'DETECTED');
  const marginal = normalizeFinding(syncnet(ok({ outcome: 'DETECTED', margin: 0.05, finding: 'x' })));
  assert.equal(marginal.outcome, 'INCONCLUSIVE');
  assert.equal(marginal.inconclusive_reason, 'marginal');
});

test('no face, no speech or too short come back NOT_APPLICABLE, which coverage math does not count as a gap', () => {
  const na = normalizeFinding(syncnet({ outcome: 'INCONCLUSIVE', applicability: 'NOT_APPLICABLE', applicability_reason: 'no face was detected', finding: 'x' }));
  assert.equal(na.outcome, 'INCONCLUSIVE');
  assert.equal(na.inconclusive_reason, 'not_applicable');
  assert.match(na.notes, /Not applicable to this clip: no face was detected/);
  const { summary } = buildReport({
    metadata: { has_audio: true },
    engines: [
      { engine_id: 'layer1_clip', execution_status: 'COMPLETED', response: { outcome: 'NOT_DETECTED', finding: 'x', decision_confidence: 0.9, margin: 1 } },
      { engine_id: 'aasist', execution_status: 'COMPLETED', response: { outcome: 'DETECTED', confidence: 0.99 } },
      syncnet({ outcome: 'INCONCLUSIVE', applicability: 'NOT_APPLICABLE', applicability_reason: 'no face was detected', finding: 'x' }),
    ],
  });
  assert.equal(summary.counts.total, 2);
});

test('SyncNet is skipped like other audio engines on a clip without audio, and a service failure is INCONCLUSIVE', () => {
  const report = buildReport({ engines: [{ engine_id: 'syncnet', execution_status: 'SKIPPED', finding: 'No audio stream' }] });
  assert.equal(report.skipped[0].engine_id, 'av.temporal.syncnet');
  const failed = normalizeFinding({ engine_id: 'syncnet', execution_status: 'FAILED', finding: 'Engine failed: timeout of 150000ms exceeded' });
  assert.equal(failed.outcome, 'INCONCLUSIVE');
  assert.equal(failed.inconclusive_reason, 'failed');
});
