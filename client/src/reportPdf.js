// Builds the PDF report client-side (jsPDF). Every engine is listed individually,
// verdict labels are verbatim, and there is deliberately no fused score.
import { jsPDF } from 'jspdf';

const VERDICT_RGB = {
  'DETECTED': [184, 119, 0], 'NOT DETECTED': [12, 122, 98], 'INCONCLUSIVE': [90, 90, 90],
  'N/A': [120, 120, 120], 'UNVERIFIABLE': [120, 120, 120],
};
const INK = [10, 10, 10], MUTED = [110, 110, 110], LINE = [215, 215, 215], VIOLET = [128, 82, 255];

function frameJpeg(video) {
  try {
    if (!video || video.readyState < 2 || !video.videoWidth) return null;
    const w = Math.min(960, video.videoWidth), h = Math.round((w * video.videoHeight) / video.videoWidth);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').drawImage(video, 0, 0, w, h);
    return { url: c.toDataURL('image/jpeg', 0.82), w, h };
  } catch (e) { return null; }
}

const OVERALL_PDF = { likely_manipulated: 'likely manipulated', likely_authentic: 'likely authentic', mixed_or_unclear: 'mixed or unclear' };

export function downloadPdf({ rows, filename, durationS, video, summary, disagreements = [], analyst = null }) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 48;
  let y = M;

  doc.setFillColor(...VIOLET); doc.triangle(M, y + 10, M + 11, y + 10, M + 5.5, y, 'F');
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(...INK);
  doc.text('TRACEFRAME · SYNTHETIC MEDIA DETECTOR', M + 18, y + 9, { charSpace: 1.4 });
  doc.setFont('helvetica', 'normal'); doc.setTextColor(...MUTED);
  doc.text(new Date().toLocaleString(), W - M, y + 9, { align: 'right' });
  y += 34;
  doc.setDrawColor(...LINE); doc.line(M, y, W - M, y); y += 34;

  doc.setFont('helvetica', 'bold'); doc.setFontSize(28); doc.setTextColor(...INK);
  doc.text('Analysis report', M, y); y += 28;
  const meta = [['File', filename || '—'],
    ['Duration', typeof durationS === 'number' ? durationS.toFixed(1) + ' s' : '—'],
    ['Engines', String(rows.length)]];
  const shot = frameJpeg(video);
  const thumbW = shot ? 230 : 0;
  let my = y;
  meta.forEach(([k, v]) => {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...MUTED); doc.text(k.toUpperCase(), M, my, { charSpace: 1 });
    doc.setFontSize(12); doc.setTextColor(...INK);
    const lines = doc.splitTextToSize(String(v), W - 2 * M - thumbW - 24);
    doc.text(lines, M, my + 15); my += 15 + lines.length * 14 + 12;
  });
  if (shot) {
    const th = (thumbW * shot.h) / shot.w;
    doc.addImage(shot.url, 'JPEG', W - M - thumbW, y - 8, thumbW, th, undefined, 'FAST');
    doc.setDrawColor(...LINE); doc.roundedRect(W - M - thumbW, y - 8, thumbW, th, 6, 6);
    my = Math.max(my, y - 8 + th + 8);
  }
  y = my + 10;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(...MUTED);
  const intro = [summary, ...disagreements, 'Each engine reports on its own. This report intentionally contains no combined real/fake score; read each verdict on its own.'].filter(Boolean).join(' ');
  const note = doc.splitTextToSize(intro, W - 2 * M);
  doc.text(note, M, y); y += note.length * 13 + 22;

  doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...MUTED);
  doc.text('ENGINE FINDINGS', M, y, { charSpace: 1.2 }); y += 10; doc.setDrawColor(...LINE); doc.line(M, y, W - M, y); y += 22;

  rows.forEach((en) => {
    const rawText = en.raw !== null ? `Raw engine output ${en.raw.toFixed(2)}: ${en.rawLabel || "the engine's own certainty in the outcome shown, uncalibrated; not a probability that the clip is fake."}` : '';
    const text = [en.note, ...(en.anomalies?.length ? ['Anomalies reported (observations about the file, not a verdict): ' + en.anomalies.join(' ')] : []), ...(en.observed?.length ? ['Observed: ' + en.observed.join('; ')] : []), rawText, en.caution || '', ...en.warnings.map((w) => `Warning: ${w}`), ...(en.family ? [`Training-data family: ${en.family.label} (${en.family.training_data}).` + (en.weights ? ` Weights: ${en.weights.source}. Licence: ${en.weights.licence}.` : '') + (en.modelHash ? ` Weights SHA-256: ${en.modelHash}.` : '')] : []), ...(en.limitations.length ? ['Limitations: ' + en.limitations.join(' ')] : [])].filter(Boolean).join(' ');
    const noteLines = text ? doc.splitTextToSize(text, W - 2 * M) : [];
    const need = 14 + 16 + 22 + noteLines.length * 13 + 26;
    if (y + need > H - 60) { doc.addPage(); y = M; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...MUTED);
    doc.text([en.domain, en.technique].filter(Boolean).join('  ·  ').toUpperCase(), M, y, { charSpace: 0.8 }); y += 16;
    doc.setFontSize(13); doc.setTextColor(...INK); doc.text(String(en.engine || '—'), M, y); y += 24;
    doc.setFontSize(17); doc.setTextColor(...(VERDICT_RGB[en.verdict] || MUTED)); doc.text(String(en.verdict), M, y);
    doc.setFontSize(8); doc.setTextColor(...MUTED); doc.text('CONFIDENCE', W - M, y - 12, { align: 'right', charSpace: 0.8 });
    doc.setFontSize(15); doc.setTextColor(...INK);
    doc.text(typeof en.confidence === 'number' ? Math.round(en.confidence * 100) + '%' : '—', W - M, y + 2, { align: 'right' });
    y += 16;
    if (noteLines.length) { doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(...MUTED); doc.text(noteLines, M, y + 4); y += noteLines.length * 13 + 4; }
    y += 12; doc.setDrawColor(...LINE); doc.line(M, y, W - M, y); y += 22;
  });

  // Only when generated on screen, and only after the evidence. Validated text; labelled; never part of the server copies.
  if (analyst?.result) {
    const r = analyst.result;
    const stub = analyst.audit?.provider === 'stub' ? 'STUB: canned text, not a real assessment. ' : '';
    const body = [
      `${stub}AI assessment: ${OVERALL_PDF[r.overall]}.`,
      r.narrative,
      ...r.reasons.map((x) => `${x.label}: ${x.point}`),
      ...r.disagreements.map((x) => `Engine disagreement: ${x}`),
      ...r.caveats.map((x) => `Caveat: ${x}`),
      analyst.footer,
    ];
    const lines = body.flatMap((t) => doc.splitTextToSize(t, W - 2 * M));
    if (y + 40 > H - 60) { doc.addPage(); y = M; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...MUTED);
    doc.text('AI ANALYST SUMMARY · AI-GENERATED', M, y, { charSpace: 1.2 }); y += 18;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    for (const line of lines) {
      if (y > H - 60) { doc.addPage(); y = M; doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(...MUTED); }
      doc.text(line, M, y); y += 13;
    }
  }

  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i); doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...MUTED);
    doc.text('TraceFrame · itemized verdicts, no combined score', M, H - 28);
    doc.text('Page ' + i + ' / ' + n, W - M, H - 28, { align: 'right' });
  }
  const base = String(filename || 'clip').replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_');
  doc.save('report-' + base + '.pdf');
}
