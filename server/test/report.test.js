import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, buildSummary, DISAGREEMENT_NOTE,
  DETECTED_LINE, DISAGREEMENT_NO_VOTE_NOTE, findDisagreements, groupFindings, SUMMARY_LINES } from '../src/normalize.js';
import { runEngines } from '../src/analyzer.js';

const finding = (domain, outcome, technique = 'Spatial', calibration = 'UNCALIBRATED') => ({
  engine_id: `${domain}.${outcome}.${technique}`,
  domain,
  technique,
  outcome,
  calibration,
});
const calibrated = (domain, outcome) => finding(domain, outcome, 'Spatial', 'CALIBRATED');
const VOCABULARY = Object.values(SUMMARY_LINES);

test('summary line comes only from the fixed vocabulary, with no percentages or labels', () => {
  const cases = [
    [[], null],
    [[finding('Face', 'INCONCLUSIVE')], null],
    [[finding('Face', 'DETECTED'), finding('Audio', 'INCONCLUSIVE')], null],
    [[finding('Face', 'DETECTED'), finding('Audio', 'DETECTED')], null],
    [[finding('Face', 'NOT_DETECTED')], { outcome: null, status: 'UNFAMILIAR', calibration: 'CALIBRATED' }],
  ];
  for (const [findings, openSet] of cases) {
    const summary = buildSummary(findings, openSet);
    assert.ok(VOCABULARY.includes(summary.line) || DETECTED_LINE.test(summary.line), summary.line);
    assert.doesNotMatch(summary.line, /independent/i);
    const text = `${summary.line} ${summary.coverage_note}`;
    assert.doesNotMatch(text, /%|\bFAKE\b|\bREAL\b/);
  }
});

test('summary picks the right vocabulary entry', () => {
  assert.equal(buildSummary([finding('Face', 'DETECTED'), finding('Audio', 'DETECTED')]).line, 'Signals detected in two domains (face-visual, audio)');
  assert.equal(buildSummary([finding('Face', 'DETECTED'), finding('Face', 'DETECTED')]).line, 'Signals detected in one domain (face-visual)');
  const calibratedUnfamiliar = { outcome: null, status: 'UNFAMILIAR', calibration: 'CALIBRATED' };
  assert.equal(buildSummary([finding('Face', 'NOT_DETECTED')], calibratedUnfamiliar).line, SUMMARY_LINES.UNFAMILIAR);
  assert.equal(buildSummary([calibrated('Face', 'NOT_DETECTED')]).line, SUMMARY_LINES.NONE);
  assert.equal(buildSummary([finding('Face', 'NOT_DETECTED')]).line, SUMMARY_LINES.NONE_UNCALIBRATED);
});

test('mostly inconclusive results say so honestly', () => {
  const summary = buildSummary([finding('Face', 'INCONCLUSIVE'), finding('Audio', 'INCONCLUSIVE'), finding('AV', 'NOT_DETECTED')]);
  assert.equal(summary.line, SUMMARY_LINES.INSUFFICIENT);
  assert.equal(summary.mostly_inconclusive, true);
  assert.match(summary.coverage_note, /Limited coverage: 2 of 3 applicable engines were inconclusive/);
  assert.match(summary.coverage_note, /not an indication of authenticity/);
});

test('all INCONCLUSIVE is never summarized as "No signals detected"', () => {
  const all = ['Face', 'Audio', 'AV', 'Provenance'].map((d) => finding(d, 'INCONCLUSIVE'));
  assert.equal(buildSummary(all).line, SUMMARY_LINES.INSUFFICIENT);
  assert.equal(buildSummary([]).line, SUMMARY_LINES.INSUFFICIENT);
});

test('"No signals detected" requires most applicable engines to return NOT_DETECTED', () => {
  const nd = (d) => finding(d, 'NOT_DETECTED');
  const inc = (d) => finding(d, 'INCONCLUSIVE');
  assert.equal(buildSummary([nd('Face'), nd('Audio'), nd('AV'), inc('Provenance')]).line, SUMMARY_LINES.NONE_UNCALIBRATED);
  // Exactly half: not "most", so coverage is insufficient.
  assert.equal(buildSummary([nd('Face'), nd('Audio'), inc('AV'), inc('Provenance')]).line, SUMMARY_LINES.INSUFFICIENT);
});

test('insufficient coverage still points to any detection', () => {
  const summary = buildSummary([
    finding('Face', 'DETECTED'),
    finding('Audio', 'INCONCLUSIVE'),
    finding('AV', 'INCONCLUSIVE'),
    finding('Provenance', 'INCONCLUSIVE'),
  ]);
  assert.equal(summary.line, SUMMARY_LINES.INSUFFICIENT);
  assert.match(summary.coverage_note, /1 engine\(s\) nevertheless reported DETECTED \(Face\)/);
});

test('findings are grouped by domain, then technique', () => {
  const groups = groupFindings([
    finding('Provenance', 'INCONCLUSIVE', 'Semantic'),
    finding('Face', 'INCONCLUSIVE', 'Temporal'),
    finding('Face', 'INCONCLUSIVE', 'Spatial'),
  ]);
  assert.deepEqual(groups.map((g) => g.domain), ['Face', 'Provenance']);
  assert.deepEqual(groups[0].techniques.map((t) => t.technique), ['Spatial', 'Temporal']);
});

test('one failing or slow engine does not fail the others', async () => {
  const engines = await runEngines(
    [
      { name: 'ok', domain: 'd', technique: 't', run: async () => ({ engine_id: 'ok', execution_status: 'COMPLETED' }) },
      { name: 'boom', domain: 'd', technique: 't', run: async () => { throw new Error('crashed'); } },
      { name: 'slow', domain: 'd', technique: 't', run: () => new Promise(() => {}) },
    ],
    50,
  );
  assert.deepEqual(engines.map((e) => e.execution_status), ['COMPLETED', 'FAILED', 'FAILED']);
  assert.match(engines[2].finding, /timed out after 50 ms/);
});

test('report exposes summary and groups', () => {
  const report = buildReport({ engines: [{ engine_id: 'deepfakebench', execution_status: 'UNAVAILABLE' }] });
  assert.equal(report.summary.line, SUMMARY_LINES.INSUFFICIENT);
  assert.equal(report.summary.mostly_inconclusive, true);
  assert.equal(report.groups[0].domain, 'Face');
});

test('"No signals detected within validated ranges" requires the NOT_DETECTED majority to be calibrated', () => {
  const nd = (d) => calibrated(d, 'NOT_DETECTED');
  assert.equal(buildSummary([nd('Face'), nd('Audio'), finding('AV', 'INCONCLUSIVE')]).line, SUMMARY_LINES.NONE);
  // Majority NOT_DETECTED, but only one of them calibrated: not enough.
  const mixed = [nd('Face'), finding('Audio', 'NOT_DETECTED'), finding('AV', 'INCONCLUSIVE')];
  assert.equal(buildSummary(mixed).line, SUMMARY_LINES.NONE_UNCALIBRATED);
});

test('an uncalibrated UNFAMILIAR open-set state does not set the summary line', () => {
  const openSet = { outcome: null, status: 'UNFAMILIAR', calibration: 'UNCALIBRATED' };
  const summary = buildSummary([finding('Face', 'NOT_DETECTED')], openSet);
  assert.equal(summary.line, SUMMARY_LINES.NONE_UNCALIBRATED);
  assert.match(summary.coverage_note, /not counted as a detection/);
});

test('opposite outcomes in the same domain produce a disagreement note', () => {
  const findings = [
    { engine_id: 'face.a', domain: 'Face', technique: 'Spatial', outcome: 'DETECTED' },
    { engine_id: 'face.b', domain: 'Face', technique: 'Spatial', outcome: 'NOT_DETECTED' },
    { engine_id: 'audio.c', domain: 'Audio', technique: 'Frequency', outcome: 'DETECTED' },
  ];
  const disagreements = findDisagreements(findings);
  assert.deepEqual(disagreements, [
    { domain: 'Face', note: DISAGREEMENT_NOTE, detected: ['face.a'], not_detected: ['face.b'], inconclusive: [], no_vote_note: DISAGREEMENT_NO_VOTE_NOTE,
      // families, not engines (a finding without a family falls back to its own id)
      detected_families: ['face.a'], not_detected_families: ['face.b'], inconclusive_families: [] },
  ]);
  const groups = groupFindings(findings);
  assert.equal(groups.find((g) => g.domain === 'Face').disagreement.note, DISAGREEMENT_NOTE);
  assert.equal(groups.find((g) => g.domain === 'Audio').disagreement, null);
  assert.equal(DISAGREEMENT_NOTE, 'Engines disagree in this domain: see both results');
});

test('many-engine disagreement lists every engine by outcome and is explicitly not a vote', () => {
  const face = (id, outcome) => ({ engine_id: id, domain: 'Face', technique: 'Spatial', outcome });
  const findings = [
    face('face.a', 'DETECTED'), face('face.b', 'DETECTED'), face('face.c', 'DETECTED'),
    face('face.d', 'NOT_DETECTED'), face('face.e', 'INCONCLUSIVE'),
  ];
  const [d] = findDisagreements(findings);
  assert.deepEqual(d.detected, ['face.a', 'face.b', 'face.c']);
  assert.deepEqual(d.not_detected, ['face.d']);
  assert.deepEqual(d.inconclusive, ['face.e']);
  assert.match(d.no_vote_note, /not a vote/);
  assert.match(d.no_vote_note, /not a measure of certainty/);
  // No majority, winner or tally is produced.
  assert.equal(Object.keys(d).some((k) => /majority|winner|score|count|tally/i.test(k)), false);
  // All agreeing is not a disagreement and carries no extra certainty field either.
  assert.deepEqual(findDisagreements([face('face.a', 'DETECTED'), face('face.b', 'DETECTED')]), []);
});

test('more engines in one domain agreeing does not upgrade the summary line', () => {
  const face = (id) => ({ engine_id: id, domain: 'Face', technique: 'Spatial', outcome: 'DETECTED', calibration: 'UNCALIBRATED' });
  const one = buildSummary([face('face.a'), { engine_id: 'audio.x', domain: 'Audio', technique: 'Frequency', outcome: 'NOT_DETECTED', calibration: 'UNCALIBRATED' }], null);
  const many = buildSummary([face('face.a'), face('face.b'), face('face.c'), face('face.d'), { engine_id: 'audio.x', domain: 'Audio', technique: 'Frequency', outcome: 'NOT_DETECTED', calibration: 'UNCALIBRATED' }], null);
  assert.equal(one.line, 'Signals detected in one domain (face-visual); audio.x did not detect');
  assert.equal(many.line, one.line);
});

test('DeepFakeBench models are one family: any number of them detecting still reads as ONE domain, and dissent is named by family', () => {
  const f = (engine_id, domain, outcome) => ({ engine_id, domain, technique: 'Spatial', outcome, calibration: 'UNCALIBRATED' });
  const dfb = (n, outcome) => f(`face.spatial.deepfakebench_${n}`, 'Face', outcome);
  const line = buildSummary([dfb('a', 'DETECTED'), dfb('b', 'DETECTED'), dfb('c', 'DETECTED'), dfb('d', 'NOT_DETECTED'), f('face.spatial.layer1', 'Face', 'NOT_DETECTED')], null).line;
  assert.equal(line, 'Signals detected in one domain (face-visual); one DeepFakeBench model and Layer 1 did not detect \u2014 see disagreement notice');
  const four = buildSummary([dfb('a', 'DETECTED'), dfb('b', 'DETECTED'), dfb('c', 'DETECTED'), dfb('d', 'DETECTED')], null).line;
  assert.equal(four, 'Signals detected in one domain (face-visual)', 'four agreeing models are still one domain, not four signals');
  for (const text of [line, four]) assert.doesNotMatch(text, /independent|multiple|majority|consensus/i);
});
