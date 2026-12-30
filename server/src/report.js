// Renders a normalized report (see normalize.js) as a PDF.
import PDFDocument from 'pdfkit';

// A raw score is never shown as a percentage.
function scoreText(finding) {
  if (finding.confidence !== null) return `confidence: ${finding.confidence.toFixed(2)}`;
  if (finding.raw_score !== null && finding.raw_score !== undefined) {
    return `raw model score${finding.raw_score_label ? ` (${finding.raw_score_label})` : ''}: ${finding.raw_score.toFixed(2)}`;
  }
  return 'score: none';
}

function findingLine(finding) {
  return (
    `${finding.engine_id} (version: ${finding.provenance.engine_version}) — ${finding.outcome}` +
    `${finding.analysis_window ? ` [FIRST ${finding.analysis_window.first_seconds} S ONLY]` : ''}` +
    ` · ${scoreText(finding)}`
  );
}

export function renderPdf(report, stream) {
  const pdf = new PDFDocument({ margin: 36 });
  pdf.pipe(stream);

  pdf.fontSize(18).text('SYNTHETIC MEDIA FORENSICS — ITEMIZED REPORT').moveDown();
  pdf.fontSize(9).text(`Analysis: ${report.analysis_id}`).text(`Date: ${report.analyzed_at}`).moveDown();

  pdf.fontSize(9).text('SUMMARY (qualitative, no fused score)');
  pdf.fontSize(13).text(report.summary.line);
  pdf.fontSize(9).text(report.summary.coverage_note).moveDown();

  for (const group of report.groups) {
    pdf.moveDown().fontSize(13).text(group.title.toUpperCase());
    if (group.disagreement) {
      const { note, detected, not_detected: notDetected } = group.disagreement;
      pdf.fontSize(9).text(`NOTE: ${note} (DETECTED: ${detected.join(', ')}; NOT_DETECTED: ${notDetected.join(', ')})`);
    }
    for (const { technique, findings } of group.techniques) {
      pdf.moveDown(0.3).fontSize(10).text(technique);
      for (const finding of findings) {
        pdf.fontSize(10).text(`  ${findingLine(finding)}`);
        pdf.fontSize(9).text(`    ${finding.notes}`);
        if (finding.caution) pdf.text(`    CAUTION: ${finding.caution}`);
        for (const warning of finding.warnings ?? []) pdf.text(`    WARNING: ${warning}`);
        if (finding.family) pdf.text(`      Training-data family: ${finding.family.label} (${finding.family.training_data})${finding.weights ? `; weights: ${finding.weights.source}; licence: ${finding.weights.licence}` : ''}`);
        if (finding.limitations?.length) {
          pdf.text('    LIMITATIONS OF THIS ENGINE:');
          for (const limitation of finding.limitations) pdf.text(`      - ${limitation}`);
        }
        for (const item of finding.evidence.items) {
          pdf.text(`    evidence: ${Object.entries(item).map(([k, v]) => `${k}=${v}`).join(', ')}`);
        }
      }
    }
  }

  if (report.skipped.length) {
    pdf.moveDown().fontSize(13).text('Skipped (structurally inapplicable)');
    pdf.fontSize(9);
    for (const item of report.skipped) pdf.text(`${item.engine_id} — ${item.reason}`);
  }

  const { context } = report;
  pdf.moveDown().fontSize(13).text('External context');
  pdf.fontSize(9).text(`Search status: ${context.status}`);
  const sourceLabel = {
    live: 'retrieved live from GDELT',
    cache: 'cached GDELT result, originally retrieved',
    'stale-cache': 'STALE cached GDELT result (GDELT could not be queried now), originally retrieved',
  }[context.news_source];
  if (sourceLabel) pdf.text(`News results: ${sourceLabel} at ${context.news_retrieved_at}`);
  for (const error of context.errors) pdf.text(error);
  for (const article of context.articles) pdf.text(`• ${article.title || article.url} (${article.source})`);
  pdf.text(`Adjudication: ${context.adjudication.verdict} — method ${context.adjudication.method}`);
  pdf.text(context.adjudication.notes);

  if (report.semantic?.status === 'ok') {
    const r = report.semantic.result;
    pdf.moveDown().fontSize(13).text('What the video shows and says (Gemini; AI-generated context, not a detection engine)');
    pdf.fontSize(9).text(r.summary);
    pdf.text(`Place: ${r.setting.place || 'not evident'} (${r.setting.place_basis}). Time: ${r.setting.time || 'not evident'} (${r.setting.time_basis}).`);
    for (const c of r.claims) pdf.text(`Claim at ${c.timestamp} (${c.speaker}): "${c.text}"`);
    for (const c of r.contradictions) pdf.text(`Inconsistency (${c.timestamps}): ${c.description}`);
    pdf.text(`${report.semantic.audit.model}, ${report.semantic.audit.timestamp}. ${report.semantic.audit.note}`);
  } else if (report.semantic && report.semantic.status !== 'not_configured' && report.semantic.status !== 'not_requested') {
    pdf.moveDown().fontSize(9).text(`Video description (Gemini): ${report.semantic.message}`);
  }

  pdf.moveDown().fontSize(13).text('Audit (not a forensic signal)');
  pdf.fontSize(9).text(`SHA-256: ${report.audit.file_sha256} (computed at ${report.audit.hash_stage})`);
  for (const [key, value] of Object.entries(report.audit.metadata)) {
    if (key !== 'metadata_tags') pdf.text(`${key}: ${value}`);
  }
  if (report.audit.gemini?.requested) pdf.text(`Sent to Google (Gemini, ${report.audit.gemini.model}): ${report.audit.gemini.sent ? `yes, at ${report.audit.gemini.sent_at}; deleted afterwards: ${report.audit.gemini.deleted === true ? 'yes' : 'not confirmed'}` : 'no'}`);
  if (report.audit.nvidia) pdf.text(`Sent to NVIDIA: ${report.audit.nvidia.sent ? `yes, at ${report.audit.nvidia.sent_at}` : 'no'}`);
  if (report.audit.nvidia?.grpc_statuses?.length) pdf.text(`NVIDIA gRPC status: ${report.audit.nvidia.grpc_statuses.join(', then ')}`);
  pdf.text(report.audit.notes);

  pdf.moveDown().fontSize(10).text(`NOTE: ${report.standing_note}`);
  pdf.fontSize(9).text(report.disclaimer);
  pdf.end();
}
