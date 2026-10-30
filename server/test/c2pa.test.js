import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { C2PA_LIMITATIONS, C2paUnavailable, interpretC2pa, verifyC2pa } from '../src/c2pa.js';
import { normalizeFinding } from '../src/normalize.js';

// Real c2patool 0.27.22 output on an asset signed with the public c2pa-rs test certificate, and the same asset with bytes flipped.
const fixture = (name) => fs.readFileSync(new URL(`./fixtures/c2pa/${name}`, import.meta.url), 'utf8');
const asRaw = (response) => ({ engine_id: 'c2pa', execution_status: 'COMPLETED', response });

test('a valid, intact manifest is NOT_DETECTED, with signer and trust state, and no overclaim', () => {
  const r = interpretC2pa({ stdout: fixture('valid-untrusted.json') });
  assert.equal(r.outcome, 'NOT_DETECTED');
  assert.match(r.finding, /present and intact.*not on a trust list/);
  assert.match(r.finding, /not that its content is true/);
  assert.ok(r.evidence.some((e) => e.metric === 'c2pa signer' && e.value === 'C2PA Signer'));
  assert.ok(r.evidence.some((e) => e.metric === 'c2pa validation state' && e.value === 'Valid'));
});

test('a tampered manifest is INCONCLUSIVE (unverifiable), never DETECTED', () => {
  const r = interpretC2pa({ stdout: fixture('tampered.json') });
  assert.equal(r.outcome, 'INCONCLUSIVE');
  assert.match(r.finding, /could not be verified.*assertion\.bmffHash\.mismatch/);
  assert.match(r.finding, /not evidence of forgery/);
});

test('no manifest is INCONCLUSIVE and says absence is not evidence of forgery', () => {
  const r = interpretC2pa({ code: 1, stdout: '', stderr: 'Error: No claim found\n' });
  assert.equal(r.outcome, 'INCONCLUSIVE');
  assert.match(r.finding, /Absence of credentials is not evidence of forgery or manipulation/);
});

test('unsupported format and tool errors are INCONCLUSIVE, with file paths removed', () => {
  assert.match(interpretC2pa({ code: 1, stderr: 'Error: Unsupported file type' }).finding, /cannot be read/);
  const r = interpretC2pa({ code: 1, stderr: 'Error: boom reading /srv/uploads/secret-name.mp4' }, '/srv/uploads/secret-name.mp4');
  assert.equal(r.outcome, 'INCONCLUSIVE');
  assert.doesNotMatch(JSON.stringify(r), /secret-name|\/srv\/uploads/);
  assert.equal(interpretC2pa({ stdout: 'not json' }).outcome, 'INCONCLUSIVE');
});

test('a manifest that declares AI-generated content surfaces a warning but is never DETECTED', () => {
  const store = JSON.parse(fixture('valid-untrusted.json'));
  const manifest = store.manifests[store.active_manifest];
  manifest.assertions = [{ label: 'c2pa.actions.v2', data: { actions: [{ action: 'c2pa.created', digitalSourceType: 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia' }] } }];
  const r = interpretC2pa({ stdout: JSON.stringify(store) });
  assert.equal(r.outcome, 'NOT_DETECTED');
  assert.match(r.warnings[0], /declares machine-generated or composited content \(trainedAlgorithmicMedia\)/);
  const finding = normalizeFinding(asRaw(r));
  assert.equal(finding.outcome, 'NOT_DETECTED');
  assert.match(finding.warnings[0], /declares machine-generated/);
});

test('the normalizer never lets C2PA report DETECTED, and carries limitations; it is excluded from the summary', () => {
  assert.equal(normalizeFinding(asRaw({ outcome: 'DETECTED', finding: 'x' })).outcome, 'INCONCLUSIVE');
  const finding = normalizeFinding(asRaw(interpretC2pa({ code: 1, stderr: 'Error: No claim found' })));
  assert.equal(finding.engine_id, 'provenance.semantic.c2pa');
  assert.equal(finding.placeholder, false);
  assert.equal(finding.summary_excluded, true);
  assert.deepEqual(finding.limitations.slice(0, 1), [C2PA_LIMITATIONS[0]]);
  assert.match(finding.limitations[0], /Absence of Content Credentials is not evidence of forgery/);
});

test('verifyC2pa: missing tool is C2paUnavailable; non-zero exit is interpreted, not thrown', async () => {
  await assert.rejects(verifyC2pa('/x.mp4', { exec: async () => { throw Object.assign(new Error('spawn'), { code: 'ENOENT' }); } }), C2paUnavailable);
  const r = await verifyC2pa('/x.mp4', { exec: async () => { throw Object.assign(new Error('failed'), { code: 1, stdout: '', stderr: 'Error: No claim found' }); } });
  assert.equal(r.outcome, 'INCONCLUSIVE');
});
