// Maps the real TraceFrame report (schema 3.0) onto the design's per-engine rows.
// Nothing is invented: confidence only appears when an engine is CALIBRATED; otherwise the raw
// model score is carried separately and labelled as such. There is no fused verdict.
const VERDICT = { DETECTED: 'DETECTED', NOT_DETECTED: 'NOT DETECTED', INCONCLUSIVE: 'INCONCLUSIVE', UNVERIFIABLE: 'UNVERIFIABLE' };

export function engineRows(report) {
  return report.findings.map((f) => ({
    domain: f.domain,
    technique: f.technique,
    engine: f.label,
    verdict: f.informational ? 'N/A' : VERDICT[f.status] || 'N/A',
    confidence: typeof f.confidence === 'number' ? f.confidence : null,
    raw: !f.informational && typeof f.raw_score === 'number' ? f.raw_score : null,
    uncalibrated: f.calibration !== 'CALIBRATED' && !f.informational && f.caution !== null,
    // Not CALIBRATED and not context: its NOT_DETECTED always carries an inline caveat on the collapsed row.
    weakWhenClear: f.calibration !== 'CALIBRATED' && !f.informational,
    model: f.caution !== null,
    caution: f.caution || null,
    note: f.notes,
    transcript: f.evidence?.transcript || null,
    rawLabel: f.raw_score_label || null,
    limitations: f.limitations || [],
    intro: f.intro || null,
    family: f.family || null,
    weights: f.weights || null,
    modelHash: f.provenance?.model_hash || null,
    // Everything the engine reported that the card does not already show (frames scored, logits, thresholds ...).
    evidenceItems: (f.evidence?.items || []).filter((e) => !/^(anomaly|observed) /.test(String(e.metric))),
    version: f.provenance?.engine_version ?? null,
    calibration: f.calibration ?? null,
    reason: f.inconclusive_reason || null,
    // An engine that was never called has no run time to show.
    durationMs: typeof f.execution?.duration_ms === 'number' && !['UNAVAILABLE', 'NOT_REQUESTED'].includes(f.execution.status) ? f.execution.duration_ms : null,
    warnings: f.warnings || [],
    runtime: f.runtime || null,
    // Container-metadata engine: anomalies it reports and the values it observed (no other engine sends these).
    anomalies: (f.evidence?.items || []).filter((e) => String(e.metric).startsWith('anomaly ')).map((e) => e.value),
    observed: (f.evidence?.items || []).filter((e) => String(e.metric).startsWith('observed ')).map((e) => `${String(e.metric).slice(9).replace(/_/g, ' ')}: ${e.value}`),
  }));
}
