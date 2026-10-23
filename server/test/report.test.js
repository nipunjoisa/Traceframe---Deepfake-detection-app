import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, buildSummary, groupFindings, SUMMARY_LINES } from '../src/normalize.js';
import { runEngines } from '../src/analyzer.js';

const finding = (domain, outcome, technique = 'Spatial') => ({ engine_id: `${domain}.${outcome}`, domain, technique, outcome });
const VOCABULARY = Object.values(SUMMARY_LINES);

test('summary line comes only from the fixed vocabulary, with no percentages or labels', () => {
  const cases = [
    [[], null],
    [[finding('Face', 'INCONCLUSIVE')], null],
    [[finding('Face', 'DETECTED'), finding('Audio', 'INCONCLUSIVE')], null],
    [[finding('Face', 'DETECTED'), finding('Audio', 'DETECTED')], null],
    [[finding('Face', 'NOT_DETECTED')], { outcome: 'DETECTED', status: 'UNFAMILIAR' }],
  ];
  for (const [findings, openSet] of cases) {
    const summary = buildSummary(findings, openSet);
    assert.ok(VOCABULARY.includes(summary.line), summary.line);
    const text = `${summary.line} ${summary.coverage_note}`;
    assert.doesNotMatch(text, /%|\bFAKE\b|\bREAL\b/);
  }
});

test('summary picks the right vocabulary entry', () => {
  assert.equal(buildSummary([finding('Face', 'DETECTED'), finding('Audio', 'DETECTED')]).line, SUMMARY_LINES.MULTIPLE);
  assert.equal(buildSummary([finding('Face', 'DETECTED'), finding('Face', 'DETECTED')]).line, SUMMARY_LINES.ONE_DOMAIN);
  assert.equal(buildSummary([finding('Face', 'NOT_DETECTED')], { outcome: 'DETECTED' }).line, SUMMARY_LINES.UNFAMILIAR);
  assert.equal(buildSummary([finding('Face', 'NOT_DETECTED')]).line, SUMMARY_LINES.NONE);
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
  assert.equal(buildSummary([nd('Face'), nd('Audio'), nd('AV'), inc('Provenance')]).line, SUMMARY_LINES.NONE);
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
  const report = buildReport({ engines: [{ engine_id: 'layer1_clip', execution_status: 'UNAVAILABLE' }] });
  assert.equal(report.summary.line, SUMMARY_LINES.INSUFFICIENT);
  assert.equal(report.summary.mostly_inconclusive, true);
  assert.equal(report.groups[0].domain, 'Face');
});
