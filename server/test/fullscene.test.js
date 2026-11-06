import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeFinding, buildSummary, findDisagreements } from '../src/normalize.js';
import { remoteAdapter } from '../src/analyzer.js';
import { engineEnabled, ENGINE_REGISTRY } from '../src/registry.js';
import { engineStatuses, ENGINE_STATUS } from '../src/health.js';
import { PIPELINE_STAGES } from '../src/analyzer.js';

const raw = (engine_id, response, extra = {}) => ({ engine_id, execution_status: 'COMPLETED', response, ...extra });
const aig = (response) => normalizeFinding(raw('aigvdet', { model_version: 'AIGVDet test', family: 'aigvdet-moonvalley', applicability: 'APPLICABLE', calibrated: false, ...response }));
const dem = (response) => normalizeFinding(raw('demamba', { model_version: 'DeMamba test', family: 'genvideo-100k', applicability: 'APPLICABLE', calibrated: false, ...response }));

test('full-scene engines are FullScene, UNCALIBRATED, carry family, weights and the honest limitations', () => {
  const f = aig({ outcome: 'DETECTED', score: 0.8, confidence: 0.8, margin: 0.6 });
  assert.equal(f.engine_id, 'fullscene.temporal.aigvdet');
  assert.equal(f.domain, 'FullScene');
  assert.equal(f.outcome, 'DETECTED');
  assert.equal(f.calibration, 'UNCALIBRATED');
  assert.equal(f.family.key, 'aigvdet-moonvalley');
  assert.match(f.weights.licence, /academic research only/);
  assert.match(f.limitations.join(' '), /Closed-source commercial generators/);
  assert.match(f.limitations.join(' '), /NOT_DETECTED is not reassurance/);
  assert.match(f.limitations.join(' '), /Moonvalley/);
  const d = dem({ outcome: 'NOT_DETECTED', score: 0.1, confidence: 0.9, margin: 0.8 });
  assert.equal(d.family.key, 'genvideo-100k');
  assert.match(d.weights.source, /THIRD-PARTY/);
  assert.match(d.limitations.join(' '), /THIRD-PARTY fine-tune/);
  assert.notEqual(f.family.key, d.family.key);
});

test('the margin gate applies: a read near the authors\' threshold is INCONCLUSIVE (marginal), not DETECTED', () => {
  const f = aig({ outcome: 'DETECTED', score: 0.5114, confidence: 0.5114, margin: 0.0229 });
  assert.equal(f.outcome, 'INCONCLUSIVE');
  assert.equal(f.inconclusive_reason, 'marginal');
});

test('too short, too small or no usable video is INCONCLUSIVE not_applicable (not a coverage gap)', () => {
  for (const make of [aig, dem]) {
    const f = make({ outcome: 'INCONCLUSIVE', applicability: 'NOT_APPLICABLE', applicability_reason: 'the clip has 4 frames; at least 10 are needed', inconclusive_reason: 'not_applicable' });
    assert.equal(f.outcome, 'INCONCLUSIVE');
    assert.equal(f.inconclusive_reason, 'not_applicable');
    assert.equal(f.applicability, 'NOT_APPLICABLE');
  }
});

test('a timeout, a missing-weights failure and an unreachable service are INCONCLUSIVE, never NOT_DETECTED', async () => {
  const timeout = aig({ outcome: 'INCONCLUSIVE', inconclusive_reason: 'timeout', finding: 'did not finish within its budget' });
  assert.equal(timeout.outcome, 'INCONCLUSIVE');
  for (const status of ['FAILED', 'UNAVAILABLE']) {
    const f = normalizeFinding({ engine_id: 'aigvdet', execution_status: status, finding: 'weights missing' });
    assert.equal(f.outcome, 'INCONCLUSIVE');
  }
  const tmp = path.join(os.tmpdir(), `fs-${process.pid}.bin`);
  await fs.writeFile(tmp, 'x');
  const noUrl = await remoteAdapter('FULLSCENE_NOT_SET_API_URL', 'aigvdet', 'fullscene', 'generated_video', tmp, 500);
  assert.equal(noUrl.execution_status, 'UNAVAILABLE');
  // a service that never answers within the adapter timeout
  const slow = http.createServer(() => {});
  await new Promise((r) => slow.listen(0, '127.0.0.1', r));
  process.env.FULLSCENE_SLOW_API_URL = `http://127.0.0.1:${slow.address().port}/score/aigvdet`;
  try {
    const out = await remoteAdapter('FULLSCENE_SLOW_API_URL', 'aigvdet', 'fullscene', 'generated_video', tmp, 300);
    assert.equal(out.execution_status, 'FAILED');
    assert.equal(normalizeFinding({ ...out, engine_id: 'aigvdet' }).outcome, 'INCONCLUSIVE');
  } finally {
    slow.closeAllConnections?.();
    slow.close();
    delete process.env.FULLSCENE_SLOW_API_URL;
    await fs.rm(tmp, { force: true });
  }
});

test('headline counts the full-scene domain once, whichever full-scene engines agree', () => {
  const both = [aig({ outcome: 'DETECTED', score: 0.9, confidence: 0.9, margin: 0.8 }), dem({ outcome: 'DETECTED', score: 0.95, confidence: 0.95, margin: 0.9 })];
  const layer1 = normalizeFinding(raw('layer1_clip', { outcome: 'NOT_DETECTED', decision_confidence: 0.9, margin: 0.9, raw_score: 0.1, model_version: 'x' }));
  const summary = buildSummary([...both, layer1], null, { has_face: false, has_audio: false });
  assert.match(summary.line, /^Signals detected in one domain \(full-scene visual\); Layer 1 did not detect/);
  assert.doesNotMatch(summary.line, /independent|two domains/);
  const dfb = normalizeFinding(raw('deepfakebench', { outcome: 'DETECTED', confidence: 0.9, score: 0.9, margin: 0.8, model_version: 'x' }));
  assert.match(buildSummary([...both, dfb, layer1], null, { has_face: true, has_audio: false }).line, /^Signals detected in two domains \(full-scene visual, face-visual\)/);
});

test('the disagreement notice lists training-data families, not engines', () => {
  const a = aig({ outcome: 'DETECTED', score: 0.9, confidence: 0.9, margin: 0.8 });
  const d = dem({ outcome: 'NOT_DETECTED', score: 0.05, confidence: 0.95, margin: 0.9 });
  const [note] = findDisagreements([a, d]);
  assert.equal(note.domain, 'FullScene');
  assert.deepEqual(note.detected_families, ['AIGVDet']);
  assert.deepEqual(note.not_detected_families, ['DeMamba (third-party)']);
  assert.match(note.no_vote_note, /Families are listed, not engines/);
  // two DeepFakeBench models on one side are one family
  const m = (id, outcome) => normalizeFinding(raw(id, { outcome, confidence: 0.9, score: outcome === 'DETECTED' ? 0.9 : 0.1, margin: 0.8, model_version: 'x' }));
  const [face] = findDisagreements([m('deepfakebench', 'DETECTED'), m('deepfakebench_ucf', 'DETECTED'), m('deepfakebench_spsl', 'NOT_DETECTED')]);
  assert.deepEqual(face.detected_families, ['DeepFakeBench models']);
});

test('registry: both engines are separate, with different families and a 90 s-or-more service timeout budget', () => {
  assert.notEqual(ENGINE_REGISTRY.aigvdet.family.key, ENGINE_REGISTRY.demamba.family.key);
  assert.notEqual(ENGINE_REGISTRY.aigvdet.family.key, ENGINE_REGISTRY.layer1_clip.family.key);
  assert.ok(ENGINE_REGISTRY.aigvdet.timeout_ms >= 90000);
});

test('DeMamba is ON by default (owner decision, 3 Nov 2026): a verdict row and a pipeline stage; DEMAMBA_ENABLED=0 turns it off', async () => {
  assert.equal(engineEnabled(ENGINE_REGISTRY.demamba, {}), true);
  assert.equal(engineEnabled(ENGINE_REGISTRY.demamba, { DEMAMBA_ENABLED: '1' }), true);
  for (const off of ['0', 'false', 'no', 'off', ' OFF ']) assert.equal(engineEnabled(ENGINE_REGISTRY.demamba, { DEMAMBA_ENABLED: off }), false, off);
  assert.equal(engineEnabled(ENGINE_REGISTRY.demamba, { DEMAMBA_ENABLED: '' }), true);
  assert.equal(engineEnabled(ENGINE_REGISTRY.aigvdet, { DEMAMBA_ENABLED: '0' }), true);
  // the analysis pipeline (module-level, default env) includes it
  assert.equal(PIPELINE_STAGES.some((s) => s.key === 'demamba'), true);
  assert.equal(PIPELINE_STAGES.some((s) => s.key === 'aigvdet'), true);
  // the engine-status panel shows it live (not disabled) by default, and as turned off with the switch, with the reason
  const url = 'http://127.0.0.1:1/score/demamba';
  const live = (await engineStatuses({ DEMAMBA_API_URL: url })).find((e) => e.id === 'fullscene.temporal.demamba');
  assert.notEqual(live.status, ENGINE_STATUS.DISABLED);
  const off = (await engineStatuses({ DEMAMBA_ENABLED: '0', DEMAMBA_API_URL: url })).find((e) => e.id === 'fullscene.temporal.demamba');
  assert.equal(off.status, ENGINE_STATUS.DISABLED);
  assert.equal(off.status, 'Turned off');
  assert.match(off.detail, /DEMAMBA_ENABLED=0/);
  assert.match(off.detail, /26% of real clips/);
  assert.match(off.detail, /third-party fine-tune/);
});

test('when enabled, the DeMamba card says: third-party, provenance unverified, 26% of real clips flagged, weak evidence', () => {
  const f = normalizeFinding(raw('demamba', { outcome: 'DETECTED', score: 0.99, confidence: 0.99, margin: 0.98, model_version: 'DeMamba test', family: 'genvideo-100k', applicability: 'APPLICABLE' }));
  const text = f.limitations.join(' ');
  assert.match(text, /THIRD-PARTY fine-tune, provenance unverified/);
  assert.match(text, /13 of 50 real clips \(26%\)/);
  assert.match(text, /DETECTED from it is weak evidence/);
  assert.match(f.weights.source, /THIRD-PARTY/);
});
