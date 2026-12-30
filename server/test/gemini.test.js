import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  FORENSIC_PROMPT, FORENSIC_SYSTEM, GEMINI_MESSAGES, NOT_CONFIGURED_MESSAGE, SEMANTIC_PROMPT, SEMANTIC_SYSTEM, apiBase, classifyHttpFailure, createGeminiSession,
  engineResponse, geminiEngine, geminiSemantic, normalizeSemantic, uploadFile, validateForensic, validateSemantic,
} from '../src/gemini.js';
import { normalizeFinding } from '../src/normalize.js';
import { FORENSIC_ANSWER, SEMANTIC_ANSWER, startMockGemini } from '../../scripts/test-helpers/mock-gemini.mjs';

const KEY = 'test-gemini-key-not-real';
const clone = (o) => JSON.parse(JSON.stringify(o));
const forensic = (edit = () => {}) => { const o = clone(FORENSIC_ANSWER); edit(o); return JSON.stringify(o); };
const semantic = (edit = () => {}) => { const o = clone(SEMANTIC_ANSWER); edit(o); return JSON.stringify(o); };

// ------------------------------------------------------------------ validation

test('forensic: a well-formed answer passes', () => {
  const v = validateForensic(forensic());
  assert.equal(v.ok, true, v.errors.join('; '));
  assert.equal(v.result.face_forgery.score, 0.82);
});

test('forensic: score contradicting the assessment, bad timestamps, certainty, and a verdict without a face are rejected', () => {
  assert.match(validateForensic(forensic((o) => { o.face_forgery.score = 0.2; })).errors.join(), /contradicts/);
  assert.match(validateForensic(forensic((o) => { o.full_scene.score = 1.4; })).errors.join(), /0 to 1/);
  assert.match(validateForensic(forensic((o) => { o.face_forgery.observations[0].timestamp = 'about one second'; })).errors.join(), /MM:SS/);
  assert.match(validateForensic(forensic((o) => { o.face_forgery.rationale = 'This is definitely a swap.'; })).errors.join(), /certainty/);
  assert.match(validateForensic(forensic((o) => { o.face_forgery.faces_present = false; })).errors.join(), /no face present requires cannot_tell/);
  assert.equal(validateForensic('Sure! Here is the JSON').ok, false);
  assert.equal(validateForensic(forensic((o) => { o.face_forgery.observations = Array(7).fill(o.face_forgery.observations[0]); })).ok, false);
});

test('semantic: a well-formed answer passes and is clipped to the whitelisted fields', () => {
  const v = validateSemantic(semantic((o) => { o.extra_field = 'dropped'; }));
  assert.equal(v.ok, true, v.errors.join('; '));
  assert.equal(v.result.extra_field, undefined);
  assert.equal(v.result.people[0].name_source, 'on_screen_text');
});

test('semantic: a name with no source in the video is rejected (never named from a face)', () => {
  assert.match(validateSemantic(semantic((o) => { o.people[0].name_source = 'none'; })).errors.join(), /named without saying where/);
  assert.equal(validateSemantic(semantic((o) => { o.people[0].name_source = 'face_recognition'; })).ok, false);
});

test('semantic: it describes, it does not judge authenticity; quoting the video in claims is fine', () => {
  assert.match(validateSemantic(semantic((o) => { o.summary = 'A deepfake of a minister speaks.'; })).errors.join(), /judges authenticity/);
  assert.match(validateSemantic(semantic((o) => { o.intent_basis = 'It looks fake.'; })).errors.join(), /judges authenticity/);
  assert.equal(validateSemantic(semantic((o) => { o.claims[0].text = 'This video is a deepfake made for an ad.'; })).ok, true);
});

test('semantic: limits on lists, timestamps and query length', () => {
  assert.equal(validateSemantic(semantic((o) => { o.claims = Array(9).fill(o.claims[0]); })).ok, false);
  assert.equal(validateSemantic(semantic((o) => { o.claims[0].timestamp = 'start'; })).ok, false);
  assert.equal(validateSemantic(semantic((o) => { o.search_queries = ['one two three four five six seven eight nine ten']; })).ok, false);
  assert.equal(validateSemantic(semantic((o) => { o.summary = 'word '.repeat(130); })).ok, false);
});

// ------------------------------------------------------------------ engine rows

test('engine rows: DETECTED with the margin gate, UNCALIBRATED, Gemini family, observations as evidence', () => {
  const v = validateForensic(forensic()).result;
  const face = normalizeFinding({ engine_id: 'gemini_face', execution_status: 'COMPLETED', response: engineResponse('face', v.face_forgery, 'mock-1') });
  assert.equal(face.engine_id, 'face.semantic.gemini');
  assert.equal(face.domain, 'Face');
  assert.equal(face.outcome, 'DETECTED');
  assert.equal(face.calibration, undefined); // calibration is no longer reported
  assert.equal(face.confidence, null);
  assert.equal(face.raw_score, 0.82);
  assert.equal(face.family.key, 'gemini');
  assert.match(face.raw_score_label, /not a probability/);
  assert.match(face.limitations.join(' '), /not a trained forensic detector/);
  assert.equal(face.evidence.items[0].label, '00:01');
  const scene = normalizeFinding({ engine_id: 'gemini_scene', execution_status: 'COMPLETED', response: engineResponse('scene', v.full_scene, 'mock-1') });
  assert.equal(scene.engine_id, 'fullscene.semantic.gemini');
  assert.equal(scene.outcome, 'NOT_DETECTED');
});

test('engine rows: a read near 0.5 is INCONCLUSIVE (marginal); no face is NOT_APPLICABLE; cannot_tell is INCONCLUSIVE', () => {
  const near = validateForensic(forensic((o) => { o.face_forgery.score = 0.55; })).result.face_forgery;
  assert.equal(normalizeFinding({ engine_id: 'gemini_face', execution_status: 'COMPLETED', response: engineResponse('face', near, 'm') }).inconclusive_reason, 'marginal');
  const none = validateForensic(forensic((o) => { o.face_forgery.faces_present = false; o.face_forgery.assessment = 'cannot_tell'; o.face_forgery.score = 0; })).result.face_forgery;
  const f = normalizeFinding({ engine_id: 'gemini_face', execution_status: 'COMPLETED', response: engineResponse('face', none, 'm') });
  assert.equal(f.applicability, 'NOT_APPLICABLE');
  assert.equal(f.outcome, 'INCONCLUSIVE');
  const unsure = validateForensic(forensic((o) => { o.full_scene.assessment = 'cannot_tell'; o.full_scene.score = 0.5; })).result.full_scene;
  assert.equal(normalizeFinding({ engine_id: 'gemini_scene', execution_status: 'COMPLETED', response: engineResponse('scene', unsure, 'm') }).outcome, 'INCONCLUSIVE');
});

// ------------------------------------------------------------------ errors

test('HTTP failures become plain messages, never raw text', () => {
  assert.equal(classifyHttpFailure(400, { error: { message: 'API key not valid. Please pass a valid API key.', details: [{ reason: 'API_KEY_INVALID' }] } }).kind, 'key_rejected');
  assert.equal(classifyHttpFailure(403, { error: { status: 'PERMISSION_DENIED', details: [{ reason: 'SERVICE_DISABLED' }] } }).kind, 'api_not_enabled');
  assert.equal(classifyHttpFailure(404, {}, 'gemini-x').message, GEMINI_MESSAGES.model_not_found('gemini-x'));
  assert.equal(classifyHttpFailure(429, {}).kind, 'rate_limited');
  assert.equal(classifyHttpFailure(500, 'html').kind, 'unavailable');
});

test('only a loopback override of the API base is honoured', () => {
  assert.equal(apiBase({ GEMINI_API_BASE: 'http://127.0.0.1:9999' }), 'http://127.0.0.1:9999');
  assert.equal(apiBase({ GEMINI_API_BASE: 'http://evil.example.com' }), 'https://generativelanguage.googleapis.com');
  assert.equal(apiBase({ GEMINI_API_BASE: 'https://127.0.0.1.evil.com' }), 'https://generativelanguage.googleapis.com');
});

test('a file that Google fails to process is reported in words, and its name is kept so it can be deleted', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gem-'));
  const file = path.join(dir, 'a.mp4');
  await fs.writeFile(file, 'x');
  const http = {
    post: async (url) => (url.endsWith('/files') ? { headers: { 'x-goog-upload-url': 'http://127.0.0.1:1/u' } } : { data: { file: { name: 'files/f1', uri: 'u', state: 'PROCESSING' } } }),
    get: async () => ({ data: { name: 'files/f1', uri: 'u', state: 'FAILED' } }),
  };
  await assert.rejects(uploadFile({ file, mimeType: 'video/mp4', apiKey: KEY, http, sleep: async () => {} }), (e) => e.kind === 'processing_failed' && e.fileName === 'files/f1');
  await fs.rm(dir, { recursive: true, force: true });
});

// ------------------------------------------------------------------ sessions: what is sent, and when

const tmpClip = async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gem-'));
  const file = path.join(dir, 'clip.mp4');
  await fs.writeFile(file, Buffer.alloc(2048, 1));
  return { file, done: () => fs.rm(dir, { recursive: true, force: true }) };
};

test('no key: nothing is sent; rows say not configured; the description is absent from view', async () => {
  const mock = await startMockGemini();
  const { file, done } = await tmpClip();
  const s = createGeminiSession(file, { env: { GEMINI_API_BASE: mock.base }, requested: true });
  assert.deepEqual(await geminiEngine(s, 'face'), { execution_status: 'UNAVAILABLE', finding: NOT_CONFIGURED_MESSAGE });
  assert.equal((await geminiSemantic(s)).status, 'not_configured');
  await s.cleanup();
  assert.equal(mock.state.calls, 0);
  await mock.stop(); await done();
});

test('key set but NOT ticked: zero calls to Google; rows NOT_REQUESTED', async () => {
  const mock = await startMockGemini();
  const { file, done } = await tmpClip();
  for (const requested of [false, 'true', 1, undefined]) {
    const s = createGeminiSession(file, { env: { GEMINI_API_KEY: KEY, GEMINI_API_BASE: mock.base }, requested });
    assert.equal((await geminiEngine(s, 'scene')).execution_status, 'NOT_REQUESTED');
    assert.equal((await geminiSemantic(s)).status, 'not_requested');
    await s.cleanup();
    assert.equal(s.record.sent, false);
  }
  assert.equal(mock.state.calls, 0);
  await mock.stop(); await done();
});

test('ticked: one upload shared by both calls, only the fixed prompts are sent, the file is deleted afterwards', async () => {
  const mock = await startMockGemini();
  const { file, done } = await tmpClip();
  const s = createGeminiSession(file, { env: { GEMINI_API_KEY: KEY, GEMINI_API_BASE: mock.base }, requested: true, metadata: { duration_seconds: 3 } });
  const [face, scene, desc] = await Promise.all([geminiEngine(s, 'face'), geminiEngine(s, 'scene'), geminiSemantic(s)]);
  await s.cleanup();
  assert.equal(face.response.outcome, 'DETECTED');
  assert.equal(scene.response.outcome, 'NOT_DETECTED');
  assert.equal(desc.status, 'ok');
  assert.equal(desc.result.claims[0].timestamp, '00:02');
  assert.equal(mock.state.starts, 1);
  assert.equal(mock.state.uploads, 1);
  assert.equal(mock.state.bytes, 2048);
  assert.equal(mock.state.generates, 2, 'one visual call answers both rows; one description call');
  assert.equal(mock.state.deletes, 1);
  assert.equal(s.record.sent, true);
  assert.equal(s.record.deleted, true);
  // Exactly the fixed instructions and prompts: no other engine's score, or verdict is ever included.
  const sent = mock.state.bodies.map((b) => ({ system: b.systemInstruction.parts[0].text, text: b.contents[0].parts.filter((p) => p.text).map((p) => p.text) }));
  assert.deepEqual(sent.map((x) => x.system).sort(), [FORENSIC_SYSTEM, SEMANTIC_SYSTEM].sort());
  assert.deepEqual(sent.flatMap((x) => x.text).sort(), [FORENSIC_PROMPT, SEMANTIC_PROMPT].sort());
  assert.ok(mock.state.bodies.every((b) => b.contents[0].parts[0].fileData.fileUri.endsWith('/files/mock1')));
  assert.ok(mock.state.bodies.every((b) => b.generationConfig.responseMimeType === 'application/json' && b.generationConfig.responseSchema));
  assert.deepEqual([...mock.state.keys], [KEY], 'the key travels only in the x-goog-api-key header');
  assert.ok(!JSON.stringify([face, scene, desc, s.record]).includes(KEY));
  await mock.stop(); await done();
});

test('too long: not sent, rows out of range', async () => {
  const mock = await startMockGemini();
  const { file, done } = await tmpClip();
  const s = createGeminiSession(file, { env: { GEMINI_API_KEY: KEY, GEMINI_API_BASE: mock.base, GEMINI_MAX_SECONDS: '10' }, requested: true, metadata: { duration_seconds: 60 } });
  const row = await geminiEngine(s, 'face');
  assert.equal(row.response.applicability, 'OUT_OF_VALIDATED_RANGE');
  assert.equal((await geminiSemantic(s)).status, 'out_of_range');
  await s.cleanup();
  assert.equal(mock.state.calls, 0);
  await mock.stop(); await done();
});

test('an invalid answer is never shown: rows FAILED in words, description rejected without its raw text', async () => {
  const mock = await startMockGemini({ forensic: { face_forgery: { score: 'high' } }, semantic: { summary: 'It is fake.' } });
  const { file, done } = await tmpClip();
  const s = createGeminiSession(file, { env: { GEMINI_API_KEY: KEY, GEMINI_API_BASE: mock.base }, requested: true });
  const row = await geminiEngine(s, 'face');
  assert.equal(row.execution_status, 'FAILED');
  assert.match(row.finding, /not in the required format/);
  const desc = await geminiSemantic(s);
  assert.equal(desc.status, 'rejected');
  assert.equal(desc.result, undefined);
  assert.equal(desc.audit.raw_response, null);
  await s.cleanup();
  await mock.stop(); await done();
});

test('stored descriptions are re-checked when a report is built', () => {
  const ok = { status: 'ok', result: validateSemantic(semantic()).result, audit: { model: 'm', validation: { ok: true, errors: [] }, raw_response: '{}' } };
  assert.equal(normalizeSemantic(ok).status, 'ok');
  const tampered = clone(ok);
  tampered.result.people[0].name_source = 'none';
  assert.equal(normalizeSemantic(tampered).status, 'rejected');
  assert.equal(normalizeSemantic(tampered).result, null);
  assert.equal(normalizeSemantic({ status: 'weird' }), null);
});
