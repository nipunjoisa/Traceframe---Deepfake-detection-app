import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { C2PA_LIMITATIONS, C2paUnavailable, interpretC2pa, verifyC2pa } from '../src/c2pa.js';
import { buildReport, normalizeFinding } from '../src/normalize.js';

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

test('CASE 1: a valid manifest declaring AI-generated content is DETECTED, as a signed declaration, with the signer shown', () => {
  const r = interpretC2pa({ stdout: fixture('ai-generated.json') });
  assert.equal(r.outcome, 'DETECTED');
  assert.equal(r.declared_ai_generated, true);
  assert.match(r.finding, /Signed declaration/);
  assert.match(r.finding, /c2pa\.created \/ trainedAlgorithmicMedia/);
  assert.match(r.finding, /signed by C2PA Signer, issuer C2PA Test Signing Cert/);
  assert.match(r.finding, /declaration by the producer of the file, not a pixel-based inference/);
  const finding = normalizeFinding(asRaw(r));
  assert.equal(finding.outcome, 'DETECTED');
  assert.equal(finding.caution, null); // not a model score: no "uncalibrated model output" caution
  assert.ok(finding.limitations.some((l) => /signed declaration by the producer of the file, not a pixel-based inference/.test(l)));
  assert.ok(finding.evidence.items.some((e) => e.metric === 'c2pa signer' && e.value === 'C2PA Signer'));
});

test('CASE 2: a valid manifest recording only AI-assisted editing stays NOT_DETECTED and is reported verbatim', () => {
  const r = interpretC2pa({ stdout: fixture('ai-edited.json') });
  assert.equal(r.outcome, 'NOT_DETECTED');
  assert.equal(r.declared_ai_generated, undefined);
  assert.match(r.finding, /records AI involvement, reported verbatim: c2pa\.edited \/ compositeWithTrainedAlgorithmicMedia/);
  assert.equal(normalizeFinding(asRaw(r)).outcome, 'NOT_DETECTED');
});

test('CASE 3: absence of credentials stays INCONCLUSIVE with the leading text, never DETECTED', () => {
  const r = interpretC2pa({ code: 1, stderr: 'Error: No claim found' });
  assert.equal(r.outcome, 'INCONCLUSIVE');
  assert.match(r.finding, /^No Content Credentials found in this file\. Absence of credentials is not evidence of forgery or manipulation\./);
  assert.match(C2PA_LIMITATIONS[0], /^Absence of Content Credentials is not evidence of forgery/);
});

test('a tampered manifest that claims AI-generated is not DETECTED: the signature must verify', () => {
  const store = JSON.parse(fixture('ai-generated.json'));
  store.validation_state = 'Invalid';
  store.validation_status = [{ code: 'assertion.bmffHash.mismatch' }];
  assert.equal(interpretC2pa({ stdout: JSON.stringify(store) }).outcome, 'INCONCLUSIVE');
});

test('the normalizer accepts C2PA DETECTED only with the signed-declaration flag; the summary counts it', () => {
  assert.equal(normalizeFinding(asRaw({ outcome: 'DETECTED', finding: 'x' })).outcome, 'INCONCLUSIVE');
  const finding = normalizeFinding(asRaw(interpretC2pa({ code: 1, stderr: 'Error: No claim found' })));
  assert.equal(finding.engine_id, 'provenance.semantic.c2pa');
  assert.equal(finding.placeholder, false);
  assert.equal(finding.summary_excluded, true);
  assert.match(finding.limitations[0], /Absence of Content Credentials is not evidence of forgery/);
  // INCONCLUSIVE/NOT_DETECTED stay out of the headline; a DETECTED declaration is in it.
  const detected = buildReport({ engines: [asRaw(interpretC2pa({ stdout: fixture('ai-generated.json') }))] });
  assert.equal(detected.summary.counts.detected, 1);
  const absent = buildReport({ engines: [asRaw(interpretC2pa({ code: 1, stderr: 'Error: No claim found' }))] });
  assert.equal(absent.summary.counts.total, 0);
});

test('verifyC2pa: missing tool is C2paUnavailable; non-zero exit is interpreted, not thrown', async () => {
  await assert.rejects(verifyC2pa('/x.mp4', { exec: async () => { throw Object.assign(new Error('spawn'), { code: 'ENOENT' }); } }), C2paUnavailable);
  const r = await verifyC2pa('/x.mp4', { exec: async () => { throw Object.assign(new Error('failed'), { code: 1, stdout: '', stderr: 'Error: No claim found' }); } });
  assert.equal(r.outcome, 'INCONCLUSIVE');
});
