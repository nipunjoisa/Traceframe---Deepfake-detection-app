// Google Gemini (hosted multimodal LLM), used for three things, all opt-in per upload:
//   1. a face-forgery read          -> engine row `face.semantic.gemini`        (Face domain)
//   2. a full-scene read            -> engine row `fullscene.semantic.gemini`   (FullScene domain)
//   3. semantic understanding       -> report.semantic (what the video shows and says; context, not a detection engine)
//
// The video, with its audio, is uploaded to Google once (Files API) and deleted again when the analysis ends.
// Nothing is sent unless GEMINI_API_KEY is set AND the box was ticked for this upload.
//
// Independence rules (deliberate):
//   - Gemini is never told any other engine's score or verdict. A model that is told
//     "the face score is 0.83" tends to find evidence for 0.83.
//   - The visual call (1 + 2) is told to judge pixels and physics only, not topic, captions or plausibility.
//   - The semantic call (3) is told never to name a person from their face; a name is reported only if it is shown or
//     spoken in the video, with where it came from.
// Every answer is checked in code (validate*) before anything reaches a viewer; the API's own schema is a request, not a
// guarantee. The key is read at call time, sent only in a header, and never logged, stored or returned.
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import axios from 'axios';

const exec = promisify(execFile);

export const KEY_ENV = 'GEMINI_API_KEY';
export const DEFAULT_MODEL = 'gemini-3.1-pro-preview';
export const API_BASE = 'https://generativelanguage.googleapis.com';
export const UPLOAD_CHECKBOX_LABEL = 'Also analyse with Google Gemini (hosted AI)';
export const UPLOAD_NOTICE = 'Uploads the video, with its audio, to Google for a face-forgery read, a full-scene read and a description of what the video shows and says. The file is deleted from Google when the analysis ends (Google deletes it after 48 hours at the latest). Use a paid API key: on the unpaid tier Google may use what you send to improve its products.';
export const NOT_CONFIGURED_MESSAGE = 'Not configured: needs GEMINI_API_KEY. The engine did not run and nothing was uploaded to Google.';
export const NOT_REQUESTED_MESSAGE = 'Not requested for this upload';
export const NOT_REPRODUCIBLE = 'NOT part of the reproducible forensic record: the output of an AI model can differ every time it is run and cannot be re-verified from the file.';
export const RAW_SCORE_LABEL = "Gemini's own 0 to 1 rating of how strongly it sees signs of manipulation. It is not a probability, and a general-purpose model is not a trained forensic detector.";

const DEFAULT_MAX_SECONDS = 300;
const DEFAULT_MAX_MB = 100;
// Video types the Gemini API accepts. Anything else (for example .mkv) is remuxed to MP4 first, without re-encoding.
const MIME = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.avi': 'video/avi', '.mpeg': 'video/mpeg', '.mpg': 'video/mpg', '.wmv': 'video/wmv', '.3gp': 'video/3gpp', '.flv': 'video/x-flv' };

export const geminiKey = (env = process.env) => String(env[KEY_ENV] ?? '').trim();
export const geminiConfigured = (env = process.env) => Boolean(geminiKey(env));
export const geminiModel = (env = process.env) => String(env.GEMINI_MODEL || DEFAULT_MODEL).trim();
// Google's endpoint always, except a loopback mock used by the tests. The key is never sent in clear to another machine.
export const apiBase = (env = process.env) => {
  const override = String(env.GEMINI_API_BASE ?? '').trim();
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(override) ? override : API_BASE;
};
const positive = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback);
const fail = (kind, message) => Object.assign(new Error(message), { kind });

// ------------------------------------------------------------------------------------------------ errors in plain words

export const GEMINI_MESSAGES = {
  key_rejected: 'Google rejected the Gemini API key. Check that it was copied correctly and that it is allowed to use the Gemini API.',
  api_not_enabled: 'The Gemini API is not enabled for this Google Cloud project. Enable it, then try again.',
  model_not_found: (model) => `Google does not offer the model "${model}" to this key. Set GEMINI_MODEL to a current model.`,
  rate_limited: 'Gemini is rate limited right now (too many requests or the quota is used). Try again later.',
  unavailable: 'Gemini could not be reached or did not answer properly. The other engines are not affected.',
  timeout: 'Gemini did not answer in time.',
  blocked: 'Gemini declined to analyse this video (its safety filter blocked the request or the answer).',
  processing_failed: 'Google could not process this video file.',
  not_json: 'Gemini answered, but not in the required format, so the answer is not shown.',
};

// Maps an HTTP failure onto one plain message. Google's error body names the reason; the status code alone is not enough.
export function classifyHttpFailure(status, body, model) {
  const err = body && typeof body === 'object' ? body.error ?? {} : {};
  const reasons = [...(err.details ?? []).map((d) => d.reason), ...(err.errors ?? []).map((d) => d.reason)].filter(Boolean).join(' ');
  const text = `${reasons} ${err.status ?? ''} ${err.message ?? ''}`;
  if (/SERVICE_DISABLED|accessNotConfigured|has not been used in project|is disabled/i.test(text)) return fail('api_not_enabled', GEMINI_MESSAGES.api_not_enabled);
  if (status === 429 || /RESOURCE_EXHAUSTED|RATE_LIMIT|quota/i.test(text)) return fail('rate_limited', GEMINI_MESSAGES.rate_limited);
  if (/API_KEY_INVALID|API key not valid|API_KEY_SERVICE_BLOCKED/i.test(text) || status === 401 || status === 403) return fail('key_rejected', GEMINI_MESSAGES.key_rejected);
  if (status === 404) return fail('model_not_found', GEMINI_MESSAGES.model_not_found(model));
  return fail('unavailable', GEMINI_MESSAGES.unavailable);
}

function networkFailure(error) {
  if (error?.kind) return error;
  if (error?.response) return classifyHttpFailure(error.response.status, error.response.data);
  if (error?.code === 'ECONNABORTED' || /timeout/i.test(String(error?.message))) return fail('timeout', GEMINI_MESSAGES.timeout);
  return fail('unavailable', GEMINI_MESSAGES.unavailable);
}

// ------------------------------------------------------------------------------------------------ Files API

// Returns { path, mimeType, cleanup }. Unsupported containers are remuxed to MP4 (stream copy, no re-encode).
export async function prepareVideo(file) {
  const ext = path.extname(file).toLowerCase();
  if (MIME[ext]) return { path: file, mimeType: MIME[ext], cleanup: async () => { } };
  const out = path.join(os.tmpdir(), `traceframe-gemini-${crypto.randomUUID()}.mp4`);
  await exec('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-i', file, '-map', '0:v:0', '-map', '0:a?', '-c', 'copy', '-movflags', '+faststart', out]);
  return { path: out, mimeType: 'video/mp4', cleanup: () => fs.rm(out, { force: true }) };
}

export async function uploadFile({ file, mimeType, apiKey, base = API_BASE, http = axios, timeoutMs = 120000, pollMs = 2000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now() }) {
  const started = now();
  const { size } = await fs.stat(file);
  const headers = { 'x-goog-api-key': apiKey };
  try {
    const start = await http.post(`${base}/upload/v1beta/files`, { file: { display_name: 'traceframe-upload' } }, {
      headers: { ...headers, 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start', 'X-Goog-Upload-Header-Content-Length': String(size), 'X-Goog-Upload-Header-Content-Type': mimeType, 'Content-Type': 'application/json' },
      timeout: 30000,
    });
    const uploadUrl = start.headers?.['x-goog-upload-url'];
    if (!uploadUrl) throw fail('unavailable', GEMINI_MESSAGES.unavailable);
    const sent = await http.post(uploadUrl, createReadStream(file), {
      headers: { ...headers, 'Content-Length': String(size), 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' },
      timeout: Math.max(10000, timeoutMs - (now() - started)), maxBodyLength: Infinity, maxContentLength: Infinity,
    });
    let meta = sent.data?.file;
    if (!meta?.name || !meta?.uri) throw fail('unavailable', GEMINI_MESSAGES.unavailable);
    // A video is processed before it can be used: wait for ACTIVE.
    while (meta.state !== 'ACTIVE') {
      if (meta.state === 'FAILED') throw Object.assign(fail('processing_failed', GEMINI_MESSAGES.processing_failed), { fileName: meta.name });
      if (now() - started > timeoutMs) throw Object.assign(fail('timeout', GEMINI_MESSAGES.timeout), { fileName: meta.name });
      await sleep(pollMs);
      meta = (await http.get(`${base}/v1beta/${meta.name}`, { headers, timeout: 15000 })).data;
    }
    return { name: meta.name, uri: meta.uri, mimeType: meta.mimeType || mimeType };
  } catch (error) {
    throw networkFailure(error);
  }
}

export async function deleteFile({ name, apiKey, base = API_BASE, http = axios }) {
  try {
    await http.delete(`${base}/v1beta/${name}`, { headers: { 'x-goog-api-key': apiKey }, timeout: 15000 });
    return true;
  } catch {
    return false; // Google deletes it after 48 hours regardless
  }
}

// One generateContent call on an uploaded file, asking for JSON in `schema`. Returns the model's text.
export async function generateJson({ fileRef, system, prompt, schema, apiKey, model, base = API_BASE, http = axios, timeoutMs = 180000 }) {
  try {
    const r = await http.post(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ fileData: { mimeType: fileRef.mimeType, fileUri: fileRef.uri } }, { text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: schema, temperature: 0 },
    }, { headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' }, timeout: timeoutMs });
    if (r.data?.promptFeedback?.blockReason) throw fail('blocked', GEMINI_MESSAGES.blocked);
    const candidate = r.data?.candidates?.[0];
    if (!candidate) throw fail('unavailable', GEMINI_MESSAGES.unavailable);
    if (['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII'].includes(candidate.finishReason)) throw fail('blocked', GEMINI_MESSAGES.blocked);
    const text = (candidate.content?.parts ?? []).filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('');
    return { text, modelVersion: String(r.data?.modelVersion || model) };
  } catch (error) {
    if (error.kind) throw error;
    if (error.response) throw classifyHttpFailure(error.response.status, error.response.data, model);
    throw networkFailure(error);
  }
}

// ------------------------------------------------------------------------------------------------ prompts and schemas

const ASSESS_FACE = ['manipulation_signs', 'no_manipulation_signs', 'cannot_tell'];
const ASSESS_SCENE = ['generation_signs', 'no_generation_signs', 'cannot_tell'];
const observation = { type: 'OBJECT', properties: { timestamp: { type: 'STRING', description: 'MM:SS' }, description: { type: 'STRING' } }, required: ['timestamp', 'description'] };

export const FORENSIC_SYSTEM = [
  'You examine a video for VISUAL and PHYSICAL signs of manipulation or AI generation. You are one of several separate checks; you are not told what the others found.',
  'Judge only what you can see: pixels, edges, motion, light, shadows, geometry, physics and lip movement against the audio.',
  'Do NOT use the topic, who the person seems to be, what is said, captions, disclaimers, watermarks or how plausible the content is. A video that claims to be fake, or is about something unlikely, is not evidence either way.',
  'Face forgery: look for blending boundaries around the face or jaw, flicker or warping of facial regions, mismatched skin texture or lighting on the face, asymmetric or unstable eyes, teeth or ears, and lips out of step with speech. If no human face is clearly visible, set faces_present to false and assessment to cannot_tell.',
  'Full scene: look for physically impossible motion, objects that change, appear or vanish, warped geometry or text, inconsistent light direction or shadows, unstable backgrounds, and the smooth, morphing texture typical of generated video.',
  'score is your own rating from 0 to 1 of how strongly you see such signs (0 none, 1 overwhelming). Keep it consistent with assessment: below 0.5 for no_*_signs, 0.5 or above for *_signs.',
  'Choose cannot_tell when the video is too short, too small, too compressed or too dark to judge. Do not guess.',
  'Every observation names a timestamp (MM:SS) and what you saw there. Give at most 6 observations per section. Never claim certainty.',
].join('\n');
export const FORENSIC_PROMPT = 'Examine this video and answer with the JSON object only.';
export const FORENSIC_SCHEMA = {
  type: 'OBJECT',
  properties: {
    face_forgery: { type: 'OBJECT', properties: { faces_present: { type: 'BOOLEAN' }, assessment: { type: 'STRING', enum: ASSESS_FACE }, score: { type: 'NUMBER', minimum: 0, maximum: 1 }, observations: { type: 'ARRAY', items: observation, maxItems: 6 }, rationale: { type: 'STRING' } }, required: ['faces_present', 'assessment', 'score', 'observations', 'rationale'] },
    full_scene: { type: 'OBJECT', properties: { assessment: { type: 'STRING', enum: ASSESS_SCENE }, score: { type: 'NUMBER', minimum: 0, maximum: 1 }, observations: { type: 'ARRAY', items: observation, maxItems: 6 }, rationale: { type: 'STRING' } }, required: ['assessment', 'score', 'observations', 'rationale'] },
  },
  required: ['face_forgery', 'full_scene'],
};

export const INTENTS = ['news_report', 'interview_or_speech', 'commentary', 'advertisement', 'entertainment_or_parody', 'instructional', 'personal_or_social', 'unclear'];
export const NAME_SOURCES = ['on_screen_text', 'spoken_in_video'];
export const SEMANTIC_SYSTEM = [
  'You describe what a video shows and says, so a person checking it knows what to look up. You judge whether the video is real, fake, edited or AI-generated;.',
  'Report what is in the video, not what you assume. For setting and time, say what in the video suggests them (signs, landmarks, language, captions, weather, dates shown) or say "not evident".',
  'People: describe each person by role and appearance. If it is a public figure, name them ! Give a name only if it appears as on-screen text or is spoken in the video, and say which (name_source). Otherwise leave named_as empty and name_source "none".',
  'Claims: list factual claims made in speech or on-screen text, quoted or closely paraphrased, with a timestamp (MM:SS) and who makes them. Mark checkable true when a fact-checker or news search could confirm or refute it.',
  'Contradictions: only inconsistencies INSIDE the video (for example a caption date that does not match what is said, or speech that does not match the caption). Do not use outside knowledge about any person, and do not list a contradiction you are unsure of.',
  'search_queries: up to 5-6 short news-search queries (2 to 6 words) for the most checkable claims, built from words and semantics in the video',
  'summary: at most 120 words.',
].join('\n');
export const SEMANTIC_PROMPT = 'Describe this video and answer with the JSON object only.';
export const SEMANTIC_SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: { type: 'STRING' },
    setting: { type: 'OBJECT', properties: { place: { type: 'STRING' }, place_basis: { type: 'STRING' }, time: { type: 'STRING' }, time_basis: { type: 'STRING' } }, required: ['place', 'place_basis', 'time', 'time_basis'] },
    people: { type: 'ARRAY', maxItems: 6, items: { type: 'OBJECT', properties: { description: { type: 'STRING' }, named_as: { type: 'STRING' }, name_source: { type: 'STRING', enum: [...NAME_SOURCES, 'none'] } }, required: ['description', 'named_as', 'name_source'] } },
    speech: { type: 'OBJECT', properties: { language: { type: 'STRING' }, gist: { type: 'STRING' } }, required: ['language', 'gist'] },
    claims: { type: 'ARRAY', maxItems: 8, items: { type: 'OBJECT', properties: { text: { type: 'STRING' }, speaker: { type: 'STRING' }, timestamp: { type: 'STRING' }, checkable: { type: 'BOOLEAN' } }, required: ['text', 'speaker', 'timestamp', 'checkable'] } },
    on_screen_text: { type: 'ARRAY', maxItems: 10, items: { type: 'STRING' } },
    intent: { type: 'STRING', enum: INTENTS },
    intent_basis: { type: 'STRING' },
    contradictions: { type: 'ARRAY', maxItems: 5, items: { type: 'OBJECT', properties: { description: { type: 'STRING' }, timestamps: { type: 'STRING' } }, required: ['description', 'timestamps'] } },
    search_queries: { type: 'ARRAY', maxItems: 3, items: { type: 'STRING' } },
  },
  required: ['summary', 'setting', 'people', 'speech', 'claims', 'on_screen_text', 'intent', 'intent_basis', 'contradictions', 'search_queries'],
};

// ------------------------------------------------------------------------------------------------ validation

const words = (s) => String(s).trim().split(/\s+/).filter(Boolean).length;
const TIMESTAMP = /^\d{1,3}:\d{2}(?::\d{2})?$/;
const CERTAINTY = /\b(definitely|certainly|undoubtedly|without (a )?doubt|proven|conclusive(ly)?|100 ?%)\b/i;
const VERDICT_WORDS = /\b(real|fakes?|deep ?fakes?|authentic|genuine|fabricated|manipulated)\b/i;
const str = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n);
const parse = (raw) => { try { const d = JSON.parse(String(raw ?? '')); return d && typeof d === 'object' && !Array.isArray(d) ? d : null; } catch { return null; } };

function checkSection(section, assessments, errors, label) {
  if (!section || typeof section !== 'object') { errors.push(`${label} missing`); return null; }
  if (!assessments.includes(section.assessment)) errors.push(`${label}: invalid assessment`);
  const score = Number(section.score);
  if (typeof section.score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1) errors.push(`${label}: score must be a number from 0 to 1`);
  const signs = section.assessment === assessments[0], none = section.assessment === assessments[1];
  if ((signs && score < 0.5) || (none && score >= 0.5)) errors.push(`${label}: score contradicts the assessment`);
  if (!Array.isArray(section.observations) || section.observations.length > 6) errors.push(`${label}: observations must be a list of at most 6`);
  else for (const o of section.observations) if (!o || !TIMESTAMP.test(String(o.timestamp ?? '').trim()) || !str(o.description, 300)) errors.push(`${label}: every observation needs a MM:SS timestamp and a description`);
  if (typeof section.rationale !== 'string' || !section.rationale.trim()) errors.push(`${label}: rationale missing`);
  else if (words(section.rationale) > 120) errors.push(`${label}: rationale too long`);
  if ([section.rationale, ...(section.observations ?? []).map((o) => o?.description)].some((t) => CERTAINTY.test(String(t ?? '')))) errors.push(`${label}: claims certainty`);
  return { assessment: section.assessment, score, observations: (section.observations ?? []).slice(0, 6).map((o) => ({ timestamp: str(o.timestamp, 9), description: str(o.description, 300) })), rationale: str(section.rationale, 900) };
}

export function validateForensic(raw) {
  const data = parse(raw);
  if (!data) return { ok: false, errors: ['not a JSON object'] };
  const errors = [];
  if (typeof data.face_forgery?.faces_present !== 'boolean') errors.push('face_forgery: faces_present must be true or false');
  const face = checkSection(data.face_forgery, ASSESS_FACE, errors, 'face_forgery');
  const scene = checkSection(data.full_scene, ASSESS_SCENE, errors, 'full_scene');
  if (data.face_forgery?.faces_present === false && data.face_forgery?.assessment !== 'cannot_tell') errors.push('face_forgery: no face present requires cannot_tell');
  if (errors.length) return { ok: false, errors };
  return { ok: true, errors: [], result: { face_forgery: { faces_present: data.face_forgery.faces_present, ...face }, full_scene: scene } };
}

export function validateSemantic(raw) {
  const data = parse(raw);
  if (!data) return { ok: false, errors: ['not a JSON object'] };
  const errors = [];
  const isStr = (v) => typeof v === 'string';
  if (!isStr(data.summary) || !data.summary.trim()) errors.push('summary missing');
  else if (words(data.summary) > 120) errors.push('summary too long');
  const s = data.setting;
  if (!s || !['place', 'place_basis', 'time', 'time_basis'].every((k) => isStr(s[k]))) errors.push('setting incomplete');
  if (!Array.isArray(data.people) || data.people.length > 6) errors.push('people must be a list of at most 6');
  else for (const p of data.people) {
    if (!p || !isStr(p.description) || !isStr(p.named_as) || ![...NAME_SOURCES, 'none'].includes(p.name_source)) { errors.push('every person needs a description, named_as and name_source'); break; }
    // A name may only come from the video itself, never from a face.
    if (p.named_as.trim() && p.name_source === 'none') errors.push('a person is named without saying where in the video the name appears');
    if (!p.named_as.trim() && p.name_source !== 'none') errors.push('name_source given without a name');
  }
  if (!data.speech || !isStr(data.speech.language) || !isStr(data.speech.gist)) errors.push('speech incomplete');
  if (!Array.isArray(data.claims) || data.claims.length > 8) errors.push('claims must be a list of at most 8');
  else for (const c of data.claims) if (!c || !isStr(c.text) || !c.text.trim() || !isStr(c.speaker) || !TIMESTAMP.test(String(c.timestamp ?? '').trim()) || typeof c.checkable !== 'boolean') { errors.push('every claim needs text, speaker, a MM:SS timestamp and checkable'); break; }
  if (!Array.isArray(data.on_screen_text) || data.on_screen_text.length > 10 || !data.on_screen_text.every(isStr)) errors.push('on_screen_text must be a list of at most 10 strings');
  if (!INTENTS.includes(data.intent)) errors.push('invalid intent');
  if (!isStr(data.intent_basis)) errors.push('intent_basis missing');
  if (!Array.isArray(data.contradictions) || data.contradictions.length > 5) errors.push('contradictions must be a list of at most 5');
  else for (const c of data.contradictions) if (!c || !isStr(c.description) || !c.description.trim() || !isStr(c.timestamps)) { errors.push('every contradiction needs a description and timestamps'); break; }
  if (!Array.isArray(data.search_queries) || data.search_queries.length > 3) errors.push('search_queries must be a list of at most 3');
  else for (const q of data.search_queries) if (!isStr(q) || words(q) < 1 || words(q) > 8 || q.length > 120) { errors.push('every search query is 1 to 8 words'); break; }
  if (errors.length) return { ok: false, errors };
  // The semantic layer describes; it does not judge authenticity.
  const describing = [data.summary, data.setting.place, data.setting.place_basis, data.setting.time, data.setting.time_basis, data.intent_basis, ...data.people.map((p) => p.description)];
  if (describing.some((t) => VERDICT_WORDS.test(t))) errors.push('judges authenticity in a descriptive field');
  if (describing.some((t) => CERTAINTY.test(t))) errors.push('claims certainty');
  if (errors.length) return { ok: false, errors };
  return {
    ok: true, errors: [],
    result: {
      summary: str(data.summary, 1200),
      setting: { place: str(s.place, 200), place_basis: str(s.place_basis, 300), time: str(s.time, 200), time_basis: str(s.time_basis, 300) },
      people: data.people.map((p) => ({ description: str(p.description, 300), named_as: str(p.named_as, 120), name_source: p.name_source })),
      speech: { language: str(data.speech.language, 60), gist: str(data.speech.gist, 600) },
      claims: data.claims.map((c) => ({ text: str(c.text, 400), speaker: str(c.speaker, 160), timestamp: str(c.timestamp, 9), checkable: c.checkable })),
      on_screen_text: data.on_screen_text.map((t) => str(t, 200)).filter(Boolean),
      intent: data.intent,
      intent_basis: str(data.intent_basis, 400),
      contradictions: data.contradictions.map((c) => ({ description: str(c.description, 400), timestamps: str(c.timestamps, 60) })),
      search_queries: data.search_queries.map((q) => str(q, 120)).filter((q) => q.length >= 4),
    },
  };
}

// ------------------------------------------------------------------------------------------------ mapping to engine rows

const TO_OUTCOME = { manipulation_signs: 'DETECTED', generation_signs: 'DETECTED', no_manipulation_signs: 'NOT_DETECTED', no_generation_signs: 'NOT_DETECTED', cannot_tell: 'INCONCLUSIVE' };

// The raw `response` an engine row normalises from (see normalize.js). Gemini's 0-1 rating goes in p_fake, its distance
// from 0.5 in margin, so the platform's uncalibrated margin gate applies to it exactly as to every other engine.
export function engineResponse(kind, section, modelVersion) {
  const base = { model_version: `Google ${modelVersion} (hosted)`, raw_score_label: RAW_SCORE_LABEL };
  if (kind === 'face' && section.faces_present === false) {
    return { ...base, applicability: 'NOT_APPLICABLE', applicability_reason: 'Gemini reported no clearly visible human face' };
  }
  const outcome = TO_OUTCOME[section.assessment];
  const what = kind === 'face' ? 'signs of face manipulation' : 'signs of AI generation or physical inconsistency in the scene';
  const said = outcome === 'DETECTED' ? `Gemini reports ${what}` : outcome === 'NOT_DETECTED' ? `Gemini reports no ${what}` : 'Gemini could not tell';
  return {
    ...base,
    outcome,
    p_fake: section.score,
    margin: Number(Math.min(1, Math.abs(section.score - 0.5) * 2).toFixed(3)),
    inconclusive_reason: outcome === 'INCONCLUSIVE' ? 'cannot_tell' : undefined,
    finding: `${said} (its own rating ${section.score.toFixed(2)}). ${section.rationale}`.slice(0, 400),
    evidence: section.observations.map((o) => ({ metric: 'observation', label: o.timestamp, value: o.description })),
  };
}

// ------------------------------------------------------------------------------------------------ one session per upload

// Lazily uploads the video once; the two calls share it. `cleanup()` deletes the uploaded file and any remuxed copy.
// `record` is filled as things happen so the audit holds even if a call later fails.
export function createGeminiSession(file, { env = process.env, http = axios, metadata = {}, requested = false, timeoutMs = 240000, prepare = prepareVideo, upload = uploadFile, generate = generateJson, remove = deleteFile } = {}) {
  const record = { requested: requested === true, configured: geminiConfigured(env), model: geminiModel(env), sent: false, sent_at: null, deleted: null };
  const maxSeconds = positive(env.GEMINI_MAX_SECONDS, DEFAULT_MAX_SECONDS);
  const maxBytes = positive(env.GEMINI_MAX_MB, DEFAULT_MAX_MB) * 1024 * 1024;
  let uploaded = null, prepared = null, forensic = null, semantic = null;

  // Why nothing is sent, or null when it may be sent.
  const blocker = () => {
    if (!record.configured) return { status: 'not_configured', message: NOT_CONFIGURED_MESSAGE };
    if (!record.requested) return { status: 'not_requested', message: NOT_REQUESTED_MESSAGE };
    if (metadata.duration_seconds > maxSeconds) return { status: 'out_of_range', message: `Not sent to Google: the video is longer than ${maxSeconds} s (GEMINI_MAX_SECONDS). This limit is TraceFrame's own.` };
    return null;
  };

  const ensureUpload = () => {
    uploaded ??= (async () => {
      const apiKey = geminiKey(env); // read at call time only
      prepared = await prepare(file);
      const { size } = await fs.stat(prepared.path);
      if (size > maxBytes) throw Object.assign(new Error(`Not sent to Google: the video is larger than ${Math.round(maxBytes / 1048576)} MB (GEMINI_MAX_MB).`), { kind: 'out_of_range' });
      record.sent = true;
      record.sent_at = new Date().toISOString();
      return upload({ file: prepared.path, mimeType: prepared.mimeType, apiKey, base: apiBase(env), http, timeoutMs: Math.floor(timeoutMs / 2) });
    })();
    return uploaded;
  };

  const ask = async (system, prompt, schema) => {
    const fileRef = await ensureUpload();
    return generate({ fileRef, system, prompt, schema, apiKey: geminiKey(env), model: record.model, base: apiBase(env), http, timeoutMs: Math.floor(timeoutMs * 0.75) });
  };

  return {
    record,
    blocker,
    // { ok, result?, errors?, error?, raw, modelVersion }
    forensic() {
      forensic ??= ask(FORENSIC_SYSTEM, FORENSIC_PROMPT, FORENSIC_SCHEMA).then(({ text, modelVersion }) => ({ ...validateForensic(text), raw: text, modelVersion }), (error) => ({ ok: false, error }));
      return forensic;
    },
    semantic() {
      semantic ??= ask(SEMANTIC_SYSTEM, SEMANTIC_PROMPT, SEMANTIC_SCHEMA).then(({ text, modelVersion }) => ({ ...validateSemantic(text), raw: text, modelVersion }), (error) => ({ ok: false, error }));
      return semantic;
    },
    async cleanup() {
      try {
        const ref = uploaded ? await uploaded.catch((e) => (e.fileName ? { name: e.fileName } : null)) : null;
        if (ref?.name) record.deleted = await remove({ name: ref.name, apiKey: geminiKey(env), base: apiBase(env), http });
      } finally {
        await prepared?.cleanup?.().catch(() => { });
      }
    },
  };
}

// The engine row for one section ('face' | 'scene'), as the raw result runEngines expects.
export async function geminiEngine(session, kind) {
  const stop = session.blocker();
  if (stop?.status === 'not_configured') return { execution_status: 'UNAVAILABLE', finding: NOT_CONFIGURED_MESSAGE };
  if (stop?.status === 'not_requested') return { execution_status: 'NOT_REQUESTED', finding: NOT_REQUESTED_MESSAGE };
  if (stop?.status === 'out_of_range') return { execution_status: 'COMPLETED', response: { applicability: 'OUT_OF_VALIDATED_RANGE', applicability_reason: stop.message, range_note: stop.message, model_version: `Google ${session.record.model}` } };
  const out = await session.forensic();
  if (out.error?.kind === 'out_of_range') return { execution_status: 'COMPLETED', response: { applicability: 'OUT_OF_VALIDATED_RANGE', applicability_reason: out.error.message, range_note: out.error.message, model_version: `Google ${session.record.model}` } };
  if (out.error) return { execution_status: 'FAILED', finding: out.error.kind ? out.error.message : GEMINI_MESSAGES.unavailable };
  if (!out.ok) return { execution_status: 'FAILED', finding: `${GEMINI_MESSAGES.not_json} (${out.errors.slice(0, 3).join('; ')})` };
  return { execution_status: 'COMPLETED', response: engineResponse(kind, kind === 'face' ? out.result.face_forgery : out.result.full_scene, out.modelVersion) };
}

// report.semantic: { status, message?, result?, audit }. Never throws.
export async function geminiSemantic(session, { now = () => new Date() } = {}) {
  const audit = { provider: 'gemini', model: session.record.model, system_prompt: SEMANTIC_SYSTEM, user_prompt: SEMANTIC_PROMPT, timestamp: now().toISOString(), raw_response: null, validation: { ok: false, errors: [] }, reproducible: false, note: NOT_REPRODUCIBLE };
  const stop = session.blocker();
  if (stop) return { status: stop.status, message: stop.message, audit };
  const out = await session.semantic();
  if (out.error) return { status: out.error.kind === 'out_of_range' ? 'out_of_range' : 'failed', message: out.error.kind ? out.error.message : GEMINI_MESSAGES.unavailable, audit };
  audit.model = out.modelVersion ?? audit.model;
  audit.validation = { ok: out.ok, errors: out.errors ?? [] };
  if (!out.ok) return { status: 'rejected', message: 'Gemini answered, but the description did not pass our checks, so it is not shown.', audit };
  audit.raw_response = out.raw;
  return { status: 'ok', result: out.result, audit };
}

// report.semantic from a stored job: the status and message, the validated description (re-checked, since stored data is
// data), and the audit. A stored description that no longer passes is not shown.
const SEMANTIC_STATUSES = ['ok', 'not_configured', 'not_requested', 'out_of_range', 'failed', 'rejected'];
export function normalizeSemantic(stored) {
  if (!stored || typeof stored !== 'object' || !SEMANTIC_STATUSES.includes(stored.status)) return null;
  const a = stored.audit ?? {};
  const audit = {
    provider: 'gemini', model: str(a.model, 120) || null, timestamp: str(a.timestamp, 40) || null,
    system_prompt: str(a.system_prompt, 4000), user_prompt: str(a.user_prompt, 400),
    validation: { ok: a.validation?.ok === true, errors: Array.isArray(a.validation?.errors) ? a.validation.errors.slice(0, 10).map((e) => str(e, 200)) : [] },
    raw_response: null, reproducible: false, note: NOT_REPRODUCIBLE,
  };
  if (stored.status !== 'ok') return { status: stored.status, message: str(stored.message, 400) || null, result: null, audit };
  const again = validateSemantic(JSON.stringify(stored.result ?? null));
  if (!again.ok) return { status: 'rejected', message: 'The stored description no longer passes our checks, so it is not shown.', result: null, audit: { ...audit, validation: { ok: false, errors: again.errors } } };
  return { status: 'ok', message: null, result: again.result, audit: { ...audit, raw_response: typeof a.raw_response === 'string' ? a.raw_response.slice(0, 20000) : null } };
}
