// Normalizing wrapper: converts the analyzer's stored output into the design
// doc's section 7 EngineFinding shape. The API, PDF/JSON reports and UI only
// consume what this module returns; adapters' raw output never passes through.
import { ENGINE_REGISTRY, DIAGNOSTICS, CALIBRATION_REGISTRY } from './registry.js';
import { normalizeContextTier } from './context-tier.js';

export const WRAPPER_VERSION = '3.0.0';
export const OUTCOMES = ['DETECTED', 'NOT_DETECTED', 'INCONCLUSIVE'];
export const CALIBRATIONS = ['CALIBRATED', 'UNCALIBRATED', 'UNKNOWN'];

export const STANDING_NOTE =
  'A NOT_DETECTED outcome means this engine did not find its specific signal. ' +
  'It does not establish authenticity.';

export const DISCLAIMER =
  'Findings are itemized per engine and are not combined into a score. ' +
  'Engines reported as INCONCLUSIVE did not reach a conclusion. ' +
  'Any AI analyst summary is separate from these findings, is labelled AI-generated and is not itself a detector.';

const LAYER1_NOT_CONFIGURED =
  'Layer 1 is not configured: set LAYER1_API_URL (services/layer1) or install the dfd-v2 venv for the ' +
  'subprocess fallback. The engine did not run; no score is inferred.';

// Accepts the spellings adapters may use and returns one of OUTCOMES, or null.
export function normalizeOutcome(value) {
  const key = String(value ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  return OUTCOMES.includes(key) ? key : null;
}

// Layer 1's contract (design doc section 18) reports `decision` rather than
// `outcome`. Binary labels map to the three-state outcome; anything else is null.
const DECISION_ALIASES = {
  FAKE: 'DETECTED',
  SYNTHETIC: 'DETECTED',
  MANIPULATED: 'DETECTED',
  '1': 'DETECTED',
  TRUE: 'DETECTED',
  REAL: 'NOT_DETECTED',
  AUTHENTIC: 'NOT_DETECTED',
  '0': 'NOT_DETECTED',
  FALSE: 'NOT_DETECTED',
};

export function normalizeDecision(value) {
  const key = String(value ?? '').trim().toUpperCase();
  return normalizeOutcome(key) ?? DECISION_ALIASES[key] ?? null;
}

// Below this confidence in its own decision, an engine's read is treated as
// ambiguous and reported INCONCLUSIVE (design doc section 7 wrapper rules).
export function minDecisionConfidence() {
  const value = Number(process.env.ENGINE_MIN_CONFIDENCE);
  return Number.isFinite(value) && process.env.ENGINE_MIN_CONFIDENCE !== '' ? value : 0.6;
}

// UNCALIBRATED engines are gated on their normalised margin from their OWN decision boundary
// (0 = on the boundary, 1 = as far as the engine can be). 0.2 equals the calibrated gate's 0.6
// confidence for a two-class engine (confidence = 0.5 + margin / 2), so the two gates agree.
export function minMargin() {
  const value = Number(process.env.ENGINE_MIN_MARGIN);
  return Number.isFinite(value) && process.env.ENGINE_MIN_MARGIN !== '' ? value : 0.2;
}

// Per-engine margin definition. AASIST and DeepFakeBench: 2|p - 0.5| (their boundary is p = 0.5;
// `confidence` is max(p, 1-p) so this is 2 * confidence - 1). Layer 1 defines its own in its
// adapter (`margin`, from the logit distance to its 1.963 operating threshold). Any other
// two-class engine falls back to 2 * confidence - 1.
export function marginOf(response, decisionConfidence) {
  const own = asConfidence(response.margin);
  if (own !== null) return own;
  return decisionConfidence === null ? null : Math.max(0, 2 * decisionConfidence - 1);
}

export const UNCALIBRATED_CAUTION =
  'Uncalibrated: no calibration mapping is registered for this engine, so its score is a raw ' +
  'model output and not a probability. Weigh this outcome accordingly.';

export function calibrationFor(engineId) {
  return CALIBRATION_REGISTRY[engineId] ? 'CALIBRATED' : 'UNCALIBRATED';
}

// Only these scalar fields of an engine's evidence items are kept; everything
// else in a third-party response is dropped (design doc section 7).
const EVIDENCE_KEYS = ['metric', 'value', 'label', 'start_frame', 'end_frame', 'start_s', 'end_s'];
const EVIDENCE_LIMIT = 24;

function isScalar(value) {
  return ['string', 'number', 'boolean'].includes(typeof value);
}

export function summarizeEvidence(items) {
  if (!Array.isArray(items)) return [];
  const summarized = [];
  for (const item of items.slice(0, EVIDENCE_LIMIT)) {
    if (!item || typeof item !== 'object') continue;
    const kept = {};
    for (const key of EVIDENCE_KEYS) {
      if (isScalar(item[key])) kept[key] = typeof item[key] === 'string' ? item[key].slice(0, 200) : item[key];
    }
    if (Object.keys(kept).length) summarized.push(kept);
  }
  return summarized;
}

// Transcript from a speech-transcription engine, whitelisted and capped.
const TRANSCRIPT_TEXT_LIMIT = 5000;
const TRANSCRIPT_SEGMENT_LIMIT = 200;

export function summarizeTranscript(response) {
  const segments = Array.isArray(response.segments) ? response.segments : [];
  return {
    language: shortString(response.language),
    language_probability: asConfidence(response.language_probability),
    duration_s: asConfidence(response.duration),
    text: typeof response.text === 'string' ? response.text.slice(0, TRANSCRIPT_TEXT_LIMIT) : '',
    segments: segments
      .slice(0, TRANSCRIPT_SEGMENT_LIMIT)
      .filter((seg) => seg && typeof seg.text === 'string')
      .map((seg) => ({ start: asConfidence(seg.start), end: asConfidence(seg.end), text: seg.text.slice(0, 500) })),
  };
}

// Short list of plain strings (limitations, warnings), capped.
function stringList(value, max = 10, length = 600) {
  return Array.isArray(value) ? value.filter((v) => typeof v === 'string' && v.trim()).slice(0, max).map((v) => v.trim().slice(0, length)) : [];
}

// Runtime/provenance details of an engine: scalar strings, numbers and booleans only.
function summarizeRuntime(value) {
  if (!value || typeof value !== 'object') return null;
  const kept = {};
  for (const [key, item] of Object.entries(value).slice(0, 20)) {
    if (['string', 'number', 'boolean'].includes(typeof item)) kept[key] = typeof item === 'string' ? item.slice(0, 200) : item;
  }
  return Object.keys(kept).length ? kept : null;
}

function shortString(value) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : null;
}

// An optional hosted engine that was not part of this run: no key, or not ticked for this upload.
export const tookNoPart = (f) => f.inconclusive_reason === 'not_configured' || f.inconclusive_reason === 'not_requested';

function shortNote(value) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 300) : null;
}

const REMOVED_ENGINES = new Set(['c2pa', 'metadata_forensics']);

function registryEntry(name) {
  return (
    ENGINE_REGISTRY[name] ?? {
      engine_id: `unregistered.${name}`,
      domain: 'Context',
      technique: 'Semantic',
      label: name,
      unregistered: true,
    }
  );
}

function asConfidence(value) {
  const number = Number(value);
  return value !== null && value !== undefined && Number.isFinite(number) ? number : null;
}

export function normalizeFinding(raw) {
  const entry = registryEntry(raw.engine_id);
  const calibration = calibrationFor(entry.engine_id);
  const response = raw.response ?? null;
  const ran = raw.execution_status === 'COMPLETED' && response !== null;
  const evidence = { items: ran ? summarizeEvidence(response.evidence) : [] };
  // Per-frame scores (DeepfakeBench): time and score only, capped.
  if (ran && Array.isArray(response.frames)) {
    evidence.frames = response.frames
      .slice(0, 32)
      .map((f) => ({ time_s: asConfidence(f?.time_s), fake_probability: asConfidence(f?.fake_probability) }))
      .filter((f) => f.fake_probability !== null);
  }
  let outcome = 'INCONCLUSIVE';
  let confidence = null;
  let rawScore = null;
  let status = null;
  let applicability = 'APPLICABLE';
  let reason = null; // why an INCONCLUSIVE finding is INCONCLUSIVE (not_applicable is not a coverage gap)
  let notes;

  // Informational engines (transcription) have no detection outcome: when they
  // succeed, outcome is null and status is TRANSCRIBED. Failures still follow
  // the contract and are INCONCLUSIVE with a reason.
  if (entry.unregistered) {
    reason = 'failed';
    notes = 'Engine is not in the engine registry; its output is not accepted.';
  } else if (raw.execution_status === 'NOT_REQUESTED') {
    reason = 'not_requested';
    notes = 'Not requested for this upload';
  } else if (raw.execution_status === 'UNAVAILABLE' && entry.needs_key) {
    reason = 'not_configured';
    notes = raw.finding || `Not configured: needs ${entry.needs_key}. The engine did not run.`;
  } else if (raw.execution_status === 'UNAVAILABLE') {
    reason = 'unavailable';
    if (entry.layer1) notes = LAYER1_NOT_CONFIGURED;
    else notes = `Not configured: set ${entry.env} to a trusted adapter endpoint. The engine did not run.`;
  } else if (raw.execution_status === 'FAILED') {
    reason = 'failed';
    notes = `Engine unreachable, timed out or errored: ${raw.finding || 'no detail'}`;
  } else if (!response) {
    reason = 'failed';
    notes = 'Engine returned no result.';
  } else if (
    // Structurally inapplicable input (e.g. no face for a face detector): not a coverage gap.
    response.applicability === 'NOT_APPLICABLE' ||
    (entry.face_probe && /a face was found in only/.test(String(response.applicability_reason ?? '')))
  ) {
    applicability = 'NOT_APPLICABLE';
    reason = 'not_applicable';
    notes = `Not applicable to this clip: ${shortString(response.applicability_reason) ?? 'the input this engine needs is not present'}.`;
  } else if (response.applicability === 'OUT_OF_VALIDATED_RANGE') {
    applicability = 'OUT_OF_VALIDATED_RANGE';
    reason = 'out_of_range';
    const why = shortString(response.applicability_reason);
    notes = shortNote(response.range_note) ?? `Input is outside the range this engine was validated on${why ? `: ${why}` : ''}.`;
  } else if (entry.informational) {
    evidence.transcript = summarizeTranscript(response);
    outcome = null;
    status = 'TRANSCRIBED';
    notes = evidence.transcript.text
      ? 'Transcription only (context, not detection). The transcript is not evidence of authenticity or manipulation.'
      : 'Transcription only (context, not detection). No speech was recognised.';
  } else {
    const reported = normalizeOutcome(response.outcome) ?? normalizeDecision(response.decision);
    // Confidence in the engine's own stated decision: an explicit field if given, else derived
    // from a p(fake)-style score as max(p, 1-p). It is never the raw p(fake) itself.
    const explicitConfidence = asConfidence(
      response.decision_confidence ?? response.calibrated_confidence ?? response.confidence,
    );
    const pFake = asConfidence(response.p_fake ?? response.raw_score ?? response.score);
    const decisionConfidence = explicitConfidence ?? (pFake === null ? null : Math.max(pFake, 1 - pFake));
    const score = explicitConfidence ?? pFake;
    const minConfidence = minDecisionConfidence();
    const margin = marginOf(response, decisionConfidence);

    if (!reported) {
      notes = 'Engine returned no recognisable outcome.';
    } else if (score !== null && (score < 0 || score > 1)) {
      applicability = 'OUT_OF_VALIDATED_RANGE';
      reason = 'out_of_range';
      notes = 'Engine score was outside the valid range [0, 1]; result not accepted.';
    } else if (
      // Two gates. CALIBRATED: calibrated confidence in the stated decision (ENGINE_MIN_CONFIDENCE).
      calibration === 'CALIBRATED' && reported !== 'INCONCLUSIVE' && decisionConfidence !== null && decisionConfidence < minConfidence
    ) {
      evidence.reported_outcome = reported;
      reason = 'marginal';
      notes = `Low-confidence read: engine reported ${reported} with confidence below ${minConfidence}.`;
    } else if (
      // UNCALIBRATED: normalised margin from the engine's own decision boundary (ENGINE_MIN_MARGIN).
      calibration !== 'CALIBRATED' && reported !== 'INCONCLUSIVE' && margin !== null && margin < minMargin()
    ) {
      evidence.reported_outcome = reported;
      evidence.margin = Number(margin.toFixed(3));
      reason = 'marginal';
      notes = `Low-confidence read (marginal read, uncalibrated): engine reported ${reported} but its normalised margin from its own decision boundary is ${margin.toFixed(2)}, below ${minMargin()}.`;
    } else {
      outcome = reported;
      if (outcome === 'INCONCLUSIVE') reason = shortString(response.inconclusive_reason) ?? 'inconclusive';
      notes = String(response.finding || 'Engine returned a result.').slice(0, 400);
    }

    // Only a registered calibration mapping turns a score into a confidence.
    if (calibration === 'CALIBRATED') confidence = decisionConfidence;
    else rawScore = entry.layer1 ? (pFake ?? score) : score;
  }

  // Long media: audio engines see only the first N seconds (analyzer.js).
  // Only for engines that were actually called.
  const analysisWindow = raw.analysed_first_seconds && raw.execution_status !== 'UNAVAILABLE'
    ? { first_seconds: raw.analysed_first_seconds, media_seconds: raw.media_duration_seconds ?? null }
    : null;
  if (analysisWindow) {
    notes = `${notes} Analysed first ${analysisWindow.first_seconds} seconds only (media is ${analysisWindow.media_seconds} s).`;
  }
  if (entry.validation_note && ran) notes = `${notes} ${entry.validation_note}`;

  const placeholder = Boolean(entry.placeholder);
  return {
    engine_id: entry.engine_id,
    label: entry.label,
    domain: entry.domain,
    technique: entry.technique,
    outcome,
    confidence,
    raw_score: rawScore,
    calibration,
    caution: ran && !entry.informational && calibration !== 'CALIBRATED' ? UNCALIBRATED_CAUTION : null,
    informational: Boolean(entry.informational),
    inconclusive_reason: outcome === 'INCONCLUSIVE' ? reason ?? 'inconclusive' : null,
    requires: entry.requires ?? [],
    family: entry.family ?? null,
    weights: entry.weights ?? null,
    intro: entry.intro ?? null,
    status: status ?? outcome,
    analysis_window: analysisWindow,
    applicability,
    evidence,
    attribution: null,
    ood_score: ran ? asConfidence(response.ood_score) : null,
    provenance: {
      engine_version: ran ? shortString(response.model_version) ?? 'unreported' : 'not run',
      model_hash: ran ? shortString(response.model_hash) : null,
      source: placeholder ? 'placeholder' : entry.hosted ? 'hosted API' : entry.env ? 'external adapter' : 'built-in',
      validated_on: CALIBRATION_REGISTRY[entry.engine_id]?.validated_on ?? entry.validated_on ?? [],
      wrapper_version: WRAPPER_VERSION,
    },
    notes: placeholder ? `PLACEHOLDER: ${notes}` : notes,
    placeholder,
    // Limitations and warnings travel with the result so the report and UI always show them.
    // An engine waiting for a key shows its limitations too: they include the terms to read before adding one.
    limitations: ran ? stringList(response.limitations?.length ? response.limitations : entry.limitations) : tookNoPart({ inconclusive_reason: reason }) ? stringList(entry.limitations) : [],
    warnings: ran ? stringList(response.warnings, 10, 400) : [],
    // What actually happened when the engine was called (COMPLETED / UNAVAILABLE / FAILED), and how long it took.
    execution: { status: raw.execution_status ?? null, duration_ms: asConfidence(raw.duration_ms) },
    raw_score_label: ran && typeof response.raw_score_label === 'string' ? response.raw_score_label.trim().slice(0, 400) || null : null,
    runtime: ran ? summarizeRuntime(response.runtime) : null,
  };
}

// Open-set / unseen-content card (design doc sections 9.2 and 18).
//
// Layer 1's unseen-content score is reported as a raw number for transparency and is never
// interpreted: m40 measured that it separates datasets, not generators (AUROC against held-out
// in-distribution video: 0.64 for DF26 closed-source fakes, but 0.63 for DF26 open-weight fakes and
// 0.63 for DF26 reals; the held-out generator Jimeng scored 0.25, i.e. LESS novel than familiar data;
// 32% of held-out in-distribution videos exceed the in-sample p95 reference). So there is no
// FAMILIAR / UNFAMILIAR state, OOD_THRESHOLD is ignored, and the score never reaches an outcome or the summary.
export const OPEN_SET_ENGINE_ID = 'face.spatial.layer1.openset';
export const OPEN_SET_REPORTED = 'RAW SCORE ONLY, NOT INTERPRETED';
export const OPEN_SET_UNAVAILABLE = 'NOT AVAILABLE';
export const OPEN_SET_NOT_EVIDENCE =
  'This score was validated and found to track dataset identity rather than generator novelty: it separates ' +
  'datasets, not generators. In measurement it ranked closed-source fakes (AUROC 0.64), open-weight fakes (0.63) ' +
  'and real videos from the same set (0.63) alike, and a genuinely held-out generator scored 0.25, i.e. it looked ' +
  'less novel than familiar data. It is reported for transparency only and must not be read as evidence of an ' +
  'unseen generator.';
export const OPEN_SET_UNAVAILABLE_NOTE =
  'Layer 1 is wired in, but it returned no unseen-content score for this clip (the engine did not run or failed). ' +
  'Open-set status is not reported.';

export function buildOpenSet(layer1Finding, threshold = process.env.OOD_THRESHOLD) {
  const calibration = calibrationFor(OPEN_SET_ENGINE_ID);
  const score = layer1Finding?.ood_score ?? null;
  const p95 = (layer1Finding?.evidence?.items ?? []).find((item) => item.metric === 'unseen_content_in_sample_p95')?.value ?? null;
  const thresholdIgnored = threshold !== undefined && threshold !== '' && asConfidence(threshold) !== null;
  let notes;
  let status;

  if (score === null) {
    status = OPEN_SET_UNAVAILABLE;
    notes = OPEN_SET_UNAVAILABLE_NOTE;
  } else {
    status = OPEN_SET_REPORTED;
    notes =
      `Layer 1 is wired in and returned a raw unseen-content score of ${score.toFixed(1)}` +
      (p95 !== null ? ` (in-sample p95 reference ${p95}; 32% of held-out in-distribution videos exceed it)` : '') +
      `. ${OPEN_SET_NOT_EVIDENCE}`;
    if (thresholdIgnored) notes += ' OOD_THRESHOLD is set in the environment but is ignored for this reason.';
  }

  return {
    engine_id: OPEN_SET_ENGINE_ID,
    label: 'Unseen-content score (Layer 1, raw)',
    domain: 'Face',
    technique: 'Spatial',
    outcome: null,
    status,
    confidence: null,
    raw_score: score,
    calibration,
    caution: null, // the not-evidence statement is part of `notes`
    applicability: 'APPLICABLE',
    evidence: { items: [], ood_score: score, ood_in_sample_p95: p95, threshold: null },
    attribution: null,
    ood_score: score,
    provenance: { ...(layer1Finding?.provenance ?? { engine_version: 'not run' }), wrapper_version: WRAPPER_VERSION },
    notes,
    placeholder: false,
  };
}

function normalizeDiagnostic(raw) {
  const entry = DIAGNOSTICS[raw.engine_id];
  const placeholder = Boolean(entry.placeholder);
  const notes = raw.finding || '';
  return {
    id: entry.id,
    title: entry.title,
    status: raw.execution_status === 'SKIPPED' ? 'SKIPPED' : 'MEASURED',
    notes: placeholder ? `PLACEHOLDER: ${notes}` : notes,
    limitations: raw.limitations ?? [],
    placeholder,
  };
}

// Section 10.1: itemized by domain, then technique, then engine.
const DOMAIN_TITLES = {
  Face: 'Face forensics',
  FullScene: 'Full-scene AI video',
  Audio: 'Audio forensics',
  AV: 'Cross-modal (audio-visual)',
  Identity: 'Identity',
  Speech: 'Speech',
  Context: 'Context',
};
const TECHNIQUE_ORDER = ['Spatial', 'Temporal', 'Frequency', 'Semantic', 'Container'];

// Section 9.4: opposite outcomes in the same domain are shown side by side
// with a note, never averaged away.
export const DISAGREEMENT_NOTE = 'Engines disagree in this domain: see both results';

// With many engines in one domain the notice lists who said what; it is never a tally to be read as a vote.
export const DISAGREEMENT_NO_VOTE_NOTE =
  'These are separate reports, not a vote: no engine overrules another, nothing is averaged, and the number of engines on either side is not a measure of certainty (several engines share training data). Families are listed, not engines.';

export function findDisagreements(findings) {
  const disagreements = [];
  for (const domain of Object.keys(DOMAIN_TITLES)) {
    const inDomain = findings.filter((f) => f.domain === domain && !f.informational);
    const detected = inDomain.filter((f) => f.outcome === 'DETECTED').map((f) => f.engine_id);
    const notDetected = inDomain.filter((f) => f.outcome === 'NOT_DETECTED').map((f) => f.engine_id);
    if (detected.length && notDetected.length) {
      // An optional engine that was not part of this run is not listed as inconclusive here.
      const took = inDomain.filter((f) => !tookNoPart(f));
      const inconclusive = took.filter((f) => f.outcome === 'INCONCLUSIVE').map((f) => f.engine_id);
      // The notice names training-data FAMILIES, not engines: engines of one family are not separate witnesses.
      const families = (outcome) => [...new Set(took.filter((f) => f.outcome === outcome).map((f) => f.family?.label ?? f.label ?? f.engine_id))];
      disagreements.push({
        domain, note: DISAGREEMENT_NOTE, detected, not_detected: notDetected, inconclusive, no_vote_note: DISAGREEMENT_NO_VOTE_NOTE,
        detected_families: families('DETECTED'), not_detected_families: families('NOT_DETECTED'), inconclusive_families: families('INCONCLUSIVE'),
      });
    }
  }
  return disagreements;
}

export function groupFindings(findings) {
  const disagreements = findDisagreements(findings);
  const groups = [];
  for (const domain of Object.keys(DOMAIN_TITLES)) {
    const inDomain = findings.filter((f) => f.domain === domain);
    if (!inDomain.length) continue;
    const techniques = TECHNIQUE_ORDER.map((technique) => ({
      technique,
      findings: inDomain.filter((f) => f.technique === technique),
    })).filter((t) => t.findings.length);
    const disagreement = disagreements.find((d) => d.domain === domain) ?? null;
    groups.push({ domain, title: DOMAIN_TITLES[domain], disagreement, techniques });
  }
  return groups;
}

// Section 10.4: qualitative summary from a fixed vocabulary only. No
// percentages, no REAL/FAKE. "No signals detected" is only allowed when most
// applicable engines actually ran and returned NOT_DETECTED.
export const SUMMARY_LINES = {
  NONE: 'No signals detected within validated ranges',
  NONE_UNCALIBRATED: 'No signals detected by the engines that ran (uncalibrated)',
  UNFAMILIAR: 'Content flagged as unfamiliar to validated engines',
  INSUFFICIENT: 'Insufficient engine coverage to assess',
};

// When something is detected the headline counts DOMAINS, never engines, and never says "independent": engines in
// one domain can share training data (the DeepFakeBench models all do), so how many of them agree says nothing about
// confirmation. Each detected domain is named; engines that did not detect are named too, grouped by family.
const DOMAIN_NAMES = { Face: 'face-visual', FullScene: 'full-scene visual', Audio: 'audio', AV: 'audio-visual', Speech: 'speech', Identity: 'identity', Context: 'context' };
const COUNT_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const word = (n) => COUNT_WORDS[n] ?? String(n);
export const DETECTED_LINE = /^Signals detected in (one|two|three|four|five|six|seven|eight|nine|\d+) domains? \(/;

function familyOf(f) {
  const id = String(f.engine_id ?? '');
  if (f.family?.key && !id.includes('deepfakebench') && !id.includes('layer1')) return { key: f.family.key, one: f.family.label, many: f.family.label };
  if (id.includes('deepfakebench')) return { key: 'deepfakebench', one: 'DeepFakeBench model', many: 'DeepFakeBench models' };
  if (id.includes('layer1')) return { key: 'layer1', one: 'Layer 1', many: 'Layer 1' };
  return { key: id, one: f.label ?? id, many: f.label ?? id };
}

export function detectedSummaryLine(findings, disagreements = []) {
  const domains = [...new Set(findings.filter((f) => f.outcome === 'DETECTED').map((f) => f.domain))];
  const names = domains.map((d) => DOMAIN_NAMES[d] ?? String(d).toLowerCase());
  let line = `Signals detected in ${word(domains.length)} domain${domains.length === 1 ? '' : 's'} (${names.join(', ')})`;
  const groups = new Map();
  for (const f of findings.filter((x) => x.outcome === 'NOT_DETECTED')) {
    const fam = familyOf(f);
    const g = groups.get(fam.key) ?? { fam, n: 0 };
    g.n += 1;
    groups.set(fam.key, g);
  }
  if (groups.size) {
    const phrases = [...groups.values()].map(({ fam, n }) => (fam.key === 'deepfakebench' ? `${word(n)} ${n === 1 ? fam.one : fam.many}` : fam.one));
    line += `; ${phrases.length > 1 ? `${phrases.slice(0, -1).join(', ')} and ${phrases[phrases.length - 1]}` : phrases[0]} did not detect`;
    if (disagreements.some((d) => domains.includes(d.domain))) line += ' \u2014 see disagreement notice';
  } else if (findings.some((f) => f.outcome === 'INCONCLUSIVE')) {
    line += '; others inconclusive';
  }
  return line;
}

// Coverage is assessed only for the modalities present in the clip. An engine whose input is absent
// (no face for a face detector, no audio for an audio engine) is not applicable and is not a coverage
// gap, whether or not it was configured. `clip` = { has_face, has_audio }, each true, false or null (unknown).
export function isApplicable(finding, clip = {}) {
  if (finding.inconclusive_reason === 'not_applicable') return false;
  return !(finding.requires ?? []).some((m) => clip[`has_${m}`] === false);
}

export function buildSummary(everyFinding, openSet, clip = { has_face: null, has_audio: null }) {
  // An optional hosted engine with no key, or not ticked for this upload, was never part of this run: it is neither a
  // coverage gap nor a count.
  const allFindings = everyFinding.filter((f) => !tookNoPart(f));
  const findings = allFindings.filter((f) => isApplicable(f, clip));
  const notApplicable = allFindings.length - findings.length;
  const detected = findings.filter((f) => f.outcome === 'DETECTED');
  const detectedDomains = [...new Set(detected.map((f) => f.domain))];
  const counts = {
    detected: detected.length,
    not_detected: findings.filter((f) => f.outcome === 'NOT_DETECTED').length,
    inconclusive: findings.filter((f) => f.outcome === 'INCONCLUSIVE').length,
    total: findings.length,
  };
  const insufficient = counts.total === 0 || counts.inconclusive * 2 > counts.total;
  const calibratedNotDetected = findings.filter(
    (f) => f.outcome === 'NOT_DETECTED' && f.calibration === 'CALIBRATED',
  ).length;
  // Open-set status is not a detection; only a calibrated UNFAMILIAR may set the line. buildOpenSet never
  // produces UNFAMILIAR today (the unseen-content score is not interpreted), so this is inert until a
  // validated, calibrated open-set method exists.
  const flaggedUnfamiliar = openSet?.status === 'UNFAMILIAR' && openSet.calibration === 'CALIBRATED';

  let line;
  if (insufficient) line = SUMMARY_LINES.INSUFFICIENT;
  else if (detected.length >= 1) line = detectedSummaryLine(findings, findDisagreements(findings));
  else if (flaggedUnfamiliar) line = SUMMARY_LINES.UNFAMILIAR;
  else if (calibratedNotDetected * 2 > counts.total) line = SUMMARY_LINES.NONE;
  else if (counts.not_detected * 2 > counts.total) line = SUMMARY_LINES.NONE_UNCALIBRATED;
  else line = SUMMARY_LINES.INSUFFICIENT;

  const notes = [];
  const present = ['face', 'audio'].filter((m) => clip[`has_${m}`] !== false);
  const absent = ['face', 'audio'].filter((m) => clip[`has_${m}`] === false);
  const coverage =
    `${counts.inconclusive} of ${counts.total} applicable engines were inconclusive ` +
    '(not configured, unavailable, failed, timed out, out of range or low-confidence).' +
    (absent.length ? ` Coverage is assessed only for what is in the clip: no ${absent.join(' or ')} track was found, so ${notApplicable} engine(s) that need it are not applicable and are not counted as gaps.` : '');
  if (insufficient) {
    notes.push(`Limited coverage: ${coverage} This is not an indication of authenticity.`);
    if (detected.length) {
      notes.push(
        `${detected.length} engine(s) nevertheless reported DETECTED (${detectedDomains.join(', ')}); ` +
          'see the itemized findings.',
      );
    }
  } else {
    notes.push(coverage);
  }
  const reported = findings.filter((f) => f.outcome !== 'INCONCLUSIVE');
  const uncalibrated = reported.filter((f) => f.calibration !== 'CALIBRATED').length;
  if (uncalibrated) {
    notes.push(`${uncalibrated} of ${reported.length} reported outcome(s) come from uncalibrated engines.`);
  }
  if (openSet?.status === 'UNFAMILIAR' && openSet.calibration !== 'CALIBRATED') {
    notes.push('Open-set status is UNFAMILIAR, based on an unvalidated threshold (not counted as a detection).');
  }

  return {
    line,
    coverage_note: notes.join(' '),
    mostly_inconclusive: insufficient,
    counts,
    not_applicable: notApplicable,
    detected_domains: detectedDomains,
    modalities: { face: clip.has_face ?? null, audio: clip.has_audio ?? null },
  };
}

// Section 12.2 AdjudicationResult. No adjudication model exists, so the
// verdict is always UNVERIFIABLE and the heuristic is labelled a placeholder.
const MIN_INDEPENDENT_SOURCES = 3;

export function buildAdjudication(context = {}) {
  const articles = context.articles ?? [];
  const independentSources = new Set(articles.map((a) => a.source).filter(Boolean)).size;
  const reason = !context.query
    ? 'no claim was supplied'
    : independentSources < MIN_INDEPENDENT_SOURCES
      ? `fewer than ${MIN_INDEPENDENT_SOURCES} independent sources were retrieved`
      : 'agreement between sources has not been assessed';

  return {
    claim: context.query ?? '',
    evidence: articles.map((a) => ({
      source: a.source ?? null,
      date: a.date ?? null,
      excerpt_ref: a.url ?? null,
      stance: 'UNKNOWN',
    })),
    verdict: 'UNVERIFIABLE',
    confidence: null,
    adjudicable: false,
    method: 'HEURISTIC_PLACEHOLDER',
    placeholder: true,
    notes:
      `PLACEHOLDER: not adjudicable because ${reason}. No adjudication model exists ` +
      '(design doc section 12.3); retrieved sources are listed for a human to assess.',
  };
}

function normalizeContext(context = {}) {
  return {
    status: context.status ?? 'NOT_REQUESTED',
    query: context.query ?? '',
    articles: context.articles ?? [],
    news_source: context.news_source ?? null,
    news_retrieved_at: context.news_retrieved_at ?? null,
    provider: context.provider ?? null,
    provider_label: context.provider_label ?? null,
    age_days: context.age_days ?? null,
    tried: context.tried ?? [],
    providers: context.providers ?? [],
    job_id: context.job_id ?? null,
    retry_after_s: context.retry_after_s ?? 0,
    rate_limited: Boolean(context.rate_limited),
    claim_checks: context.claim_checks ?? [],
    fact_check: context.fact_check ?? null,
    errors: context.errors ?? [],
    adjudication: buildAdjudication(context),
  };
}

// What is in the clip. Audio: the container probe. Face: a face detector found faces (true), or every
// face detector reported no face (false), or it cannot be told because none of them ran (null).
export function clipModalities(findings, metadata) {
  const probes = findings.filter((f) => Object.values(ENGINE_REGISTRY).some((e) => e.face_probe && e.engine_id === f.engine_id));
  let has_face = null;
  if (probes.some((f) => f.outcome === 'DETECTED' || f.outcome === 'NOT_DETECTED')) has_face = true;
  else if (probes.length && probes.every((f) => f.inconclusive_reason === 'not_applicable')) has_face = false;
  return { has_face, has_audio: typeof metadata?.has_audio === 'boolean' ? metadata.has_audio : null };
}

export function buildReport(stored, { analysisId = null } = {}) {
  const findings = [];
  const skipped = [];
  const diagnostics = [];

  for (const raw of stored.engines ?? []) {
    // Engines under development produce no output, including in older stored jobs.
    if (ENGINE_REGISTRY[raw.engine_id]?.under_development) continue;
    // Engines removed from the platform stay out of older stored jobs too, rather than showing as unregistered.
    if (REMOVED_ENGINES.has(raw.engine_id)) continue;
    if (DIAGNOSTICS[raw.engine_id]) {
      diagnostics.push(normalizeDiagnostic(raw));
    } else if (raw.execution_status === 'SKIPPED') {
      const entry = registryEntry(raw.engine_id);
      skipped.push({
        engine_id: entry.engine_id,
        label: entry.label,
        domain: entry.domain,
        technique: entry.technique,
        reason: `Structurally inapplicable: ${raw.finding || 'skipped'}`,
      });
    } else {
      findings.push(normalizeFinding(raw));
    }
  }

  const layer1 = findings.find((f) => f.engine_id === ENGINE_REGISTRY.layer1_clip.engine_id);
  const clip = clipModalities(findings, stored.metadata);
  const openSet = buildOpenSet(layer1);

  return {
    schema_version: '3.0',
    analysis_id: analysisId,
    analyzed_at: stored.analyzed_at,
    summary: buildSummary(findings.filter((f) => !f.informational), openSet, clip),
    open_set: openSet,
    findings,
    groups: groupFindings(findings),
    disagreements: findDisagreements(findings),
    skipped,
    diagnostics,
    context: normalizeContext(stored.context),
    // Present only when the optional context tier was on for this analysis. Never a finding, never counted.
    ...(stored.context_tier ? { context_tier: normalizeContextTier(stored.context_tier) } : {}),
    audit: {
      file_sha256: stored.file_sha256,
      hash_stage: stored.hash_stage ?? 'LEGACY_AFTER_PROBE',
      hashed_at: stored.hashed_at ?? null,
      metadata: stored.metadata ?? {},
      notes: 'Audit information. Metadata is never used to classify a video.',
      // What actually left this computer for NVIDIA. Absent on jobs from before the per-upload choice existed.
      ...(stored.nvidia_upload ? { nvidia: { requested: stored.nvidia_upload.requested === true, sent: stored.nvidia_upload.sent === true, sent_at: stored.nvidia_upload.sent_at ?? null, grpc_statuses: Array.isArray(stored.nvidia_upload.grpc_statuses) ? stored.nvidia_upload.grpc_statuses : [] } } : {}),
    },
    standing_note: STANDING_NOTE,
    disclaimer: DISCLAIMER,
  };
}
