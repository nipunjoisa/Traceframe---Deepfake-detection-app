import React, { useRef } from 'react';
import { useBrain } from './useBrain.js';
import { downloadPdf } from './reportPdf.js';
import { FrameStrip, Waveform } from './Media.jsx';
import { AuditPanel, DownloadLinks, RunStatus, StandingNote } from './Panels.jsx';

// Shape + colour, so colour is never the only cue. Labels are verbatim.
const VERDICTS = {
  'DETECTED': { cls: 'v-detected', icon: <path d="M10 2 18 17H2z" fill="currentColor" /> },
  'NOT DETECTED': { cls: 'v-not-detected', icon: <path d="M10 2 18 17H2z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /> },
  'INCONCLUSIVE': { cls: 'v-inconclusive', icon: <path d="M10 2 18 17H2z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeDasharray="3 3" /> },
  'N/A': { cls: 'v-na', icon: <path d="M3 10h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /> },
  'UNVERIFIABLE': { cls: 'v-unverifiable', icon: <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeDasharray="2 3" /> },
};

function Row({ en, i }) {
  const v = VERDICTS[en.verdict] || VERDICTS['N/A'];
  return (
    <li className="engine-row fade-up" style={{ '--i': i }}>
      <p className="t-label-sm c-ash">{[en.domain, en.technique].filter(Boolean).join(' · ')}</p>
      <p className="t-h2xs">{en.engine || '—'}</p>
      <div className="engine-head">
        <span className={`verdict ${v.cls}`}><svg viewBox="0 0 20 20" aria-hidden="true">{v.icon}</svg><span>{en.verdict}</span></span>
        <div className="conf">
          <small className="t-label-sm c-ash">Confidence</small>
          <span>{typeof en.confidence === 'number' ? Math.round(en.confidence * 100) + '%' : '—'}</span>
        </div>
      </div>
      {en.note && <p className="t-body c-mist">{en.note}</p>}
      {en.raw !== null && (
        <p className="t-caption c-ash">
          Raw engine output {en.raw.toFixed(2)}:{' '}
          {en.rawLabel || 'the engine’s own certainty in the outcome shown above, uncalibrated. It is not a probability that the clip is fake.'}
        </p>
      )}
      {en.anomalies?.length > 0 && (
        <div style={{ display: 'grid', gap: 6, marginTop: 4 }}>
          <p className="t-label-sm c-ash">Anomalies reported (observations about the file, not a verdict)</p>
          <ul className="t-caption c-mist" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
            {en.anomalies.map((a) => <li key={a}>{a}</li>)}
          </ul>
        </div>
      )}
      {en.observed?.length > 0 && <p className="t-caption c-ash">Observed: {en.observed.join(' · ')}</p>}
      {en.caution && <p className="t-caption c-amber">⚠ {en.caution}</p>}
      {en.warnings.map((w) => <p key={w} className="t-caption c-amber">⚠ {w}</p>)}
      {en.limitations.length > 0 && (
        <div style={{ borderLeft: '2px solid var(--color-saffron-spark)', paddingLeft: 14, display: 'grid', gap: 8, marginTop: 6 }}>
          <p className="t-label-sm c-ash">Limitations of this engine</p>
          <ul className="t-caption c-mist" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
            {en.limitations.map((l) => <li key={l}>{l}</li>)}
          </ul>
        </div>
      )}
      {en.transcript && <p className="t-body c-mist" style={{ fontStyle: 'italic' }}>“{typeof en.transcript === 'string' ? en.transcript : en.transcript.text || JSON.stringify(en.transcript)}”</p>}
    </li>
  );
}

const NO_VOTE = 'These are separate reports, not a vote: no engine overrules another, nothing is averaged, and the number of engines on either side is not a measure of certainty (several engines share training data).';

function disagreementParts(report, d) {
  const label = (id) => report.findings.find((f) => f.engine_id === id)?.label ?? id;
  return {
    detected: d.detected.map(label).join('; '),
    notDetected: d.not_detected.map(label).join('; '),
    inconclusive: (d.inconclusive ?? []).map(label).join('; '),
  };
}

export function disagreementTexts(report) {
  return (report.disagreements ?? []).map((d) => {
    const p = disagreementParts(report, d);
    return `${d.note} (${d.domain}). Report DETECTED: ${p.detected}. Report NOT DETECTED: ${p.notDetected}.${p.inconclusive ? ` INCONCLUSIVE: ${p.inconclusive}.` : ''} ${NO_VOTE}`;
  });
}

// Same-domain engines that reached opposite outcomes: stated, never resolved, averaged or counted as a vote.
function Disagreements({ report }) {
  const items = report.disagreements ?? [];
  if (!items.length) return null;
  return (
    <div role="note" aria-label="Engine disagreement" style={{ borderLeft: '2px solid var(--color-saffron-spark)', paddingLeft: 14, display: 'grid', gap: 10, marginBottom: 'var(--spacing-36)' }}>
      {items.map((d) => {
        const p = disagreementParts(report, d);
        return (
          <div key={d.domain} className="t-caption" style={{ display: 'grid', gap: 4 }}>
            <p><b>{d.note}</b> ({d.domain})</p>
            <p>DETECTED: {p.detected}</p>
            <p>NOT DETECTED: {p.notDetected}</p>
            {p.inconclusive && <p>INCONCLUSIVE: {p.inconclusive}</p>}
            <p>{NO_VOTE}</p>
          </div>
        );
      })}
    </div>
  );
}

// Raw unseen-content score from Layer 1: reported for transparency, never interpreted, never a verdict.
function OpenSetCard({ openSet }) {
  if (!openSet) return null;
  return (
    <section className="engine-row" aria-label="Unseen-content score" style={{ marginTop: 'var(--spacing-60)' }}>
      <p className="t-label-sm c-ash">Face · Spatial · not a detection</p>
      <p className="t-h2xs">{openSet.label}</p>
      <div className="engine-head">
        <span className="verdict v-na"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 10h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg><span>{openSet.status}</span></span>
        <div className="conf">
          <small className="t-label-sm c-ash">Raw score</small>
          <span>{typeof openSet.raw_score === 'number' ? openSet.raw_score.toFixed(1) : '—'}</span>
        </div>
      </div>
      <p className="t-body c-mist">{openSet.notes}</p>
    </section>
  );
}

export function Results({ report, frames, frameSrc, wave, rows, openSet, summary, filename, durationS, videoUrl, recorded, onRestart }) {
  const canvas = useRef(null);
  const video = useRef(null);
  useBrain(canvas, { spin: 0.08, frames: [{ x: 0.1, y: 0, scale: 1.1, dim: 0.22 }] });

  return (
    <>
      <canvas id="stage" ref={canvas} aria-hidden="true" />
      <div className="shell page" style={{ paddingBottom: 'var(--spacing-120)', paddingTop: 80 }}>
        <main className="report" style={{ paddingTop: 'var(--spacing-60)' }}>
          <aside className="report-aside">
            <p className="t-label c-amber" style={{ marginBottom: 'var(--spacing-24)' }}>{recorded ? 'Report · recorded sample' : 'Report'}</p>
            <h1 className="t-heading-sm">Engine findings</h1>
            {videoUrl && (
              <div className="video-frame report-video">
                <video ref={video} src={videoUrl + '#t=0.1'} controls playsInline preload="metadata" />
              </div>
            )}
            <dl style={{ marginTop: 'var(--spacing-30)', display: 'grid', gap: 'var(--spacing-12)' }}>
              <div><dt className="t-label-sm c-ash">File</dt><dd className="t-h2xs" style={{ wordBreak: 'break-all', margin: 0 }}>{filename || '—'}</dd></div>
              <div><dt className="t-label-sm c-ash">Duration</dt><dd className="t-h2xs" style={{ margin: 0 }}>{typeof durationS === 'number' ? durationS.toFixed(1) + ' s' : '—'}</dd></div>
            </dl>
            {summary && <p className="t-body" style={{ marginTop: 'var(--spacing-30)', maxWidth: 380 }}>{summary}</p>}
            <p className="t-body c-mist" style={{ marginTop: 'var(--spacing-12)', maxWidth: 380 }}>
              Each engine reports on its own. There is deliberately no combined score.
            </p>
            <div className="report-actions">
              <button type="button" className="btn-primary"
                onClick={() => downloadPdf({ rows, filename, durationS, video: video.current, summary, disagreements: disagreementTexts(report) })}>
                <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M10 3v9m0 0-3.5-3.5M10 12l3.5-3.5M4 15.5h12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                Download PDF report
              </button>
              <a href="/" className="btn-outline" onClick={(e) => { e.preventDefault(); onRestart(); }}>Analyze another clip</a>
            </div>
            <DownloadLinks report={report} recorded={recorded} />
          </aside>
          <section aria-live="polite">
            <Disagreements report={report} />
            <ol className="engines">{rows.map((en, i) => <Row key={en.engine + i} en={en} i={i} />)}</ol>
            <OpenSetCard openSet={openSet} />
            <FrameStrip frames={frames} srcFor={frameSrc} />
            <Waveform wave={wave} transcript={rows.find((r) => r.transcript)?.transcript} />
            <RunStatus report={report} />
            <AuditPanel report={report} />
            <StandingNote report={report} />
          </section>
        </main>
      </div>
    </>
  );
}
