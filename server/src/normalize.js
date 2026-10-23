// Normalizing wrapper: converts the analyzer's stored output into the design
// doc's section 7 EngineFinding shape. The API, PDF/JSON reports and UI only
// consume what this module returns; adapters' raw output never passes through.
import { ENGINE_REGISTRY, DIAGNOSTICS, CALIBRATION_REGISTRY } from './registry.js';

export const WRAPPER_VERSION = '3.0.0';
export const OUTCOMES = ['DETECTED', 'NOT_DETECTED', 'INCONCLUSIVE'];
export const CALIBRATIONS = ['CALIBRATED', 'UNCALIBRATED', 'UNKNOWN'];

export const STANDING_NOTE =
  'A NOT_DETECTED outcome means this engine did not find its specific signal. ' +
  'It does not establish authenticity.';

export const DISCLAIMER =
  'No fused verdict. Findings are itemized per engine and are not combined into a score. ' +
  'Engines reported as INCONCLUSIVE did not reach a conclusion.';

const AWAITING_CHECKPOINT =
  'Awaiting trained checkpoint: Layer 1 has no frozen checkpoint yet, so it did not run. ' +
  'No score is inferred.';

// Accepts the spellings adapters may use and returns one of OUTCOMES, or null.
export function normalizeOutcome(value) {
  const key = String(value ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  return OUTCOMES.includes(key) ? key : null;
}

export function calibrationFor(engineId) {
  return CALIBRATION_REGISTRY[engineId] ? 'CALIBRATED' : 'UNCALIBRATED';
}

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
  const evidence = {};
  let outcome = 'INCONCLUSIVE';
  let confidence = null;
  let applicability = 'APPLICABLE';
  let notes;

  if (entry.unregistered) {
    notes = 'Engine is not in the engine registry; its output is not accepted.';
  } else if (raw.execution_status === 'UNAVAILABLE') {
    if (entry.layer1) notes = AWAITING_CHECKPOINT;
    else if (entry.unavailable_note) notes = entry.unavailable_note;
    else notes = `Not configured: set ${entry.env} to a trusted adapter endpoint. The engine did not run.`;
  } else if (raw.execution_status === 'FAILED') {
    notes = `Engine unreachable, timed out or errored: ${raw.finding || 'no detail'}`;
  } else if (!response) {
    notes = 'Engine returned no result.';
  } else if (response.applicability === 'OUT_OF_VALIDATED_RANGE') {
    applicability = 'OUT_OF_VALIDATED_RANGE';
    notes = 'Input is outside the range this engine was validated on.';
  } else {
    const reported = normalizeOutcome(response.outcome);
    const reportedConfidence = asConfidence(response.calibrated_confidence ?? response.confidence);

    if (!reported) {
      notes = 'Engine returned no recognisable outcome.';
    } else if (calibration !== 'CALIBRATED') {
      evidence.reported_outcome = reported;
      notes =
        `Engine reported ${reported}, but no calibration mapping is registered for it, ` +
        'so the result is not accepted.';
    } else if (reportedConfidence !== null && (reportedConfidence < 0 || reportedConfidence > 1)) {
      applicability = 'OUT_OF_VALIDATED_RANGE';
      notes = 'Engine confidence was outside the valid range [0, 1]; result not accepted.';
    } else {
      outcome = reported;
      confidence = reportedConfidence;
      notes = String(response.finding || 'Engine returned a result.').slice(0, 400);
    }
  }

  const placeholder = Boolean(entry.placeholder);
  return {
    engine_id: entry.engine_id,
    label: entry.label,
    domain: entry.domain,
    technique: entry.technique,
    outcome,
    confidence,
    calibration,
    applicability,
    evidence,
    attribution: null,
    ood_score: null,
    provenance: {
      engine_version: raw.engine_version ?? 'unknown',
      wrapper_version: WRAPPER_VERSION,
    },
    notes: placeholder ? `PLACEHOLDER: ${notes}` : notes,
    placeholder,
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
    claim_checks: context.claim_checks ?? [],
    errors: context.errors ?? [],
    adjudication: buildAdjudication(context),
  };
}

export function buildReport(stored, { analysisId = null } = {}) {
  const findings = [];
  const skipped = [];
  const diagnostics = [];

  for (const raw of stored.engines ?? []) {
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

  return {
    schema_version: '3.0',
    analysis_id: analysisId,
    analyzed_at: stored.analyzed_at,
    findings,
    skipped,
    diagnostics,
    context: normalizeContext(stored.context),
    audit: {
      file_sha256: stored.file_sha256,
      hash_stage: stored.hash_stage ?? 'LEGACY_AFTER_PROBE',
      hashed_at: stored.hashed_at ?? null,
      metadata: stored.metadata ?? {},
      notes: 'Audit information only. Metadata is never used as a forensic signal.',
    },
    standing_note: STANDING_NOTE,
    disclaimer: DISCLAIMER,
  };
}
