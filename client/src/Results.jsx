import React, { useRef } from 'react';
import { useBrain } from './useBrain.js';
import { downloadPdf } from './reportPdf.js';
import { FrameStrip, Waveform } from './Media.jsx';
import { AuditPanel, DownloadLinks, RunStatus } from './Panels.jsx';
import { ContextPanel } from './Context.jsx';
import { AnalystSummary } from './AnalystSummary.jsx';
import { RecordedBanner } from './Extras.jsx';
import { SemanticPanel } from './Semantic.jsx';

// Shape + colour, so colour is never the only cue. Labels are verbatim.
const VERDICTS = {
  'DETECTED': { cls: 'v-detected', icon: <path d="M10 2 18 17H2z" fill="currentColor" /> },
  'NOT DETECTED': { cls: 'v-not-detected', icon: <path d="M10 2 18 17H2z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /> },
  'INCONCLUSIVE': { cls: 'v-inconclusive', icon: <path d="M10 2 18 17H2z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeDasharray="3 3" /> },
  'N/A': { cls: 'v-na', icon: <path d="M3 10h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /> },
  'UNVERIFIABLE': { cls: 'v-unverifiable', icon: <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeDasharray="2 3" /> },
};

const DEFAULT_RAW_LABEL = 'the engine’s own certainty in the outcome shown above. It is not a probability that the clip is fake.';

// Text that two or more engines in a group carry identically (same limitations, same caution) is
// shown once, naming the engines that carry it, instead of repeating on every card. Nothing is dropped.
function sharedTexts(rows) {
  const carriers = new Map();
  for (const en of rows) {
    const texts = new Set([...en.limitations, en.caution, en.raw !== null ? en.rawLabel || DEFAULT_RAW_LABEL : null].filter(Boolean));
    for (const t of texts) carriers.set(t, [...(carriers.get(t) || []), en.engine]);
  }
  return new Map([...carriers].filter(([, engines]) => engines.length >= 2));
}

// Engines that were called and gave an answer are shown up front. The rest (not configured, not ticked, not applicable to
// this clip, out of range, failed or timed out) sit behind the "other engines" button. Older reports without an
// execution record fall back to the reason alone.
const NO_RESULT = new Set(['not_configured', 'not_requested', 'unavailable', 'failed', 'not_applicable', 'out_of_range']);
export const hasResult = (en) => (en.executed ? en.executed === 'COMPLETED' : true) && !NO_RESULT.has(en.reason);

// Display groups. SyncNet (audio-visual sync) is shown under Audio forensics; the server's own domains, and so the
// headline and the disagreement notice, are unchanged.
const DISPLAY_DOMAIN = { AV: 'Audio' };
const displayDomain = (en) => DISPLAY_DOMAIN[en.domain] ?? en.domain;
const TITLE_FALLBACK = { Face: 'Face forensics', FullScene: 'Full-scene AI video', Audio: 'Audio forensics' };

function tally(rows) {
  const n = (v) => rows.filter((r) => r.verdict === v).length;
  return [['DETECTED', 'detected'], ['NOT DETECTED', 'not detected'], ['INCONCLUSIVE', 'inconclusive']]
    .map(([v, word]) => (n(v) ? `${n(v)} ${word}` : null)).filter(Boolean).join(' · ');
}

function Group({ title, domain, rows, offset, showConfidence, idPrefix = 'group' }) {
  const shared = rows.length > 1 ? sharedTexts(rows) : new Map();
  const hide = new Set(shared.keys());
  // One block per distinct set of carrying engines.
  const blocks = new Map();
  for (const [text, engines] of shared) {
    const key = engines.join('\u0000');
    blocks.set(key, { engines, texts: [...(blocks.get(key)?.texts || []), text] });
  }
  const isCaution = (t) => rows.some((r) => r.caution === t);
  const isRaw = (t) => t === DEFAULT_RAW_LABEL || rows.some((r) => r.rawLabel === t);
  return (
    <section className="engine-group" id={`${idPrefix}-${domain}`} aria-label={idPrefix === 'group' ? title : `${title} (no result)`} style={{ marginBottom: 'var(--spacing-18)', scrollMarginTop: 80 }}>
      <details open className="engine-group-dropdown" data-testid={`${idPrefix}-${domain}`}>
      <summary className="t-label c-amber" style={{ cursor: 'pointer', marginBottom: 6, display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 10px' }}>
        <span>{title} · {rows.length} {rows.length === 1 ? 'engine' : 'engines'}</span>
        <span className="t-label-sm c-ash" style={{ textTransform: 'none', letterSpacing: 0 }}>{tally(rows)}</span>
      </summary>
      <ol className="engines" style={{ gap: 0 }}>
        {rows.map((en, i) => <Row key={en.engine + i} en={en} i={offset + i} shared={hide} showConfidence={showConfidence} />)}
      </ol>
      {blocks.size > 0 && (
        <details className="shared-notes" style={{ marginTop: 6 }}>
          <summary className="t-caption c-ash" style={{ cursor: 'pointer' }}>Limitations and notes shared by engines in this group</summary>
          {[...blocks.values()].map(({ engines, texts }) => (
            <div key={engines.join('|')} style={{ borderLeft: '2px solid var(--color-saffron-spark)', paddingLeft: 14, display: 'grid', gap: 6, margin: '10px 0' }}>
              <p className="t-label-sm c-ash">{engines.length === rows.length ? 'Applies to every engine in this group' : `Applies to: ${engines.join('; ')}`}</p>
              {texts.filter(isCaution).map((t) => <p key={t} className="t-caption c-amber">{t}</p>)}
              {texts.filter((t) => isRaw(t) && !isCaution(t)).map((t) => <p key={t} className="t-caption c-ash">Raw engine output: {t}</p>)}
              <ul className="t-caption c-mist" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
                {texts.filter((t) => !isCaution(t) && !isRaw(t)).map((l) => <li key={l}>{l}</li>)}
              </ul>
            </div>
          ))}
        </details>
      )}
      </details>
    </section>
  );
}

// Engines grouped by modality in the server's group order; every engine keeps its own card.
function Groups({ rows, report, idPrefix = 'group' }) {
  const showConfidence = rows.some((r) => typeof r.confidence === 'number');
  const titles = new Map([...Object.entries(TITLE_FALLBACK), ...(report.groups ?? []).map((g) => [g.domain, g.title])]);
  const order = [...(report.groups ?? []).map((g) => g.domain), ...rows.map(displayDomain)].map((d) => DISPLAY_DOMAIN[d] ?? d).filter((d, i, a) => a.indexOf(d) === i);
  let offset = 0;
  return order.map((domain) => {
    const group = rows.filter((r) => displayDomain(r) === domain);
    if (!group.length) return null;
    const node = <Group key={domain} domain={domain} title={titles.get(domain) ?? domain} rows={group} offset={offset} showConfidence={showConfidence} idPrefix={idPrefix} />;
    offset += group.length;
    return node;
  });
}

// Engines with no result for this clip, behind one button. Each keeps its row and its (i) details.
function OtherEngines({ rows, report }) {
  const [shown, setShown] = React.useState(false);
  if (!rows.length) return null;
  return (
    <section aria-label="Engines with no result" data-testid="other-engines" style={{ marginBottom: 'var(--spacing-18)' }}>
      <button type="button" className="btn-outline" aria-expanded={shown} onClick={() => setShown((s) => !s)} style={{ padding: '8px 16px', fontSize: 12 }}>
        {shown ? 'Hide' : 'View'} {rows.length} other {rows.length === 1 ? 'engine' : 'engines'} (not run, not configured or no result for this clip)
      </button>
      {shown && <div style={{ marginTop: 'var(--spacing-18)' }}><Groups rows={rows} report={report} idPrefix="other" /></div>}
    </section>
  );
}

// An engine with many own limitations shows the points that matter most (closed-source generators,
// in-domain recall) and folds the rest behind an expander; nothing is dropped.
const KEY_LIMITATION = /closed-source|in-domain recall|provenance unverified|uploaded to NVIDIA|Evaluation License/i;
const COLLAPSE_OVER = 4;

function Limitations({ items }) {
  const key = items.length > COLLAPSE_OVER ? items.filter((l) => KEY_LIMITATION.test(l)) : items;
  const rest = items.length > COLLAPSE_OVER ? items.filter((l) => !KEY_LIMITATION.test(l)) : [];
  return (
    <div style={{ borderLeft: '2px solid var(--color-saffron-spark)', paddingLeft: 14, display: 'grid', gap: 8, marginTop: 6 }}>
      <p className="t-label-sm c-ash">Limitations of this engine</p>
      <ul className="t-caption c-mist" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
        {key.map((l) => <li key={l}>{l}</li>)}
      </ul>
      {rest.length > 0 && (
        <details>
          <summary className="t-caption c-ash" style={{ cursor: 'pointer' }}>Show all {items.length} limitations ({rest.length} more)</summary>
          <ul className="t-caption c-mist" style={{ margin: '8px 0 0', paddingLeft: 18, display: 'grid', gap: 6 }}>
            {rest.map((l) => <li key={l}>{l}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}

const REASONS = {
  not_applicable: 'not applicable to this clip', not_configured: 'not configured', not_requested: 'not requested for this upload', unavailable: 'engine not configured or unavailable', failed: 'engine failed or timed out',
  marginal: 'marginal read (too close to the engine’s own threshold)', out_of_range: 'input outside the validated range',
  inconclusive: 'inconclusive',
};

// One line per engine: name, modality, verdict. Everything else (reasons, raw scores, timings, cautions,
// limitations) is behind the row's expander, so every verdict stays visible while collapsed.
function Row({ en, i, shared, showConfidence = true }) {
  const [open, setOpen] = React.useState(false);
  const [more, setMore] = React.useState(false);
  const hide = (text) => shared.has(text);
  const v = VERDICTS[en.verdict] || VERDICTS['N/A'];
  const icon = <svg viewBox="0 0 20 20" aria-hidden="true">{v.icon}</svg>;
  const own = en.limitations.filter((l) => !hide(l));
  return (
    <li className="engine-row fade-up" style={{ '--i': i, gap: 0, borderTop: '1px solid var(--color-line, rgba(255,255,255,.12))' }}>
      <details className="engine-details" onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, padding: '8px 0', cursor: 'pointer', listStyle: 'none' }} aria-label={`${en.engine}: ${en.verdict}. ${open ? 'Hide' : 'Show'} information`}>
          <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 12px', minWidth: 0 }}>
            <span className={open ? 'c-amber' : 'c-ash'} aria-hidden="true" data-testid="engine-info" style={{ display: 'inline-flex', alignSelf: 'center', flex: 'none' }}>
              <svg viewBox="0 0 20 20" width="18" height="18"><circle cx="10" cy="10" r="8.2" fill={open ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6" /><path d="M10 8.6v5.4" stroke={open ? 'var(--color-void)' : 'currentColor'} strokeWidth="1.8" strokeLinecap="round" /><circle cx="10" cy="5.9" r="1.15" fill={open ? 'var(--color-void)' : 'currentColor'} /></svg>
            </span>
            <span className="t-h2xs">{en.engine || '—'}</span>
            <span className="t-label-sm c-ash">{[en.domain, en.technique].filter(Boolean).join(' · ')}{en.limitations.length && !(en.weakWhenClear && en.verdict === 'NOT DETECTED') ? ' · limitations inside' : ''}</span>
            {en.weakWhenClear && en.verdict === 'NOT DETECTED' && (
              <span className="t-label-sm c-amber">{en.model ? 'weak evidence, see limitations' : 'not a clearance, see limitations'}</span>
            )}
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 14, flex: 'none' }}>
            {showConfidence && typeof en.confidence === 'number' && <span className="conf">{Math.round(en.confidence * 100)}%</span>}
            <span className={`verdict ${v.cls}`} style={{ fontSize: 'var(--text-heading-2xs)' }}>{icon}<span>{en.verdict}</span></span>
          </span>
        </summary>
        <div className="engine-row" style={{ gap: 8, padding: '4px 0 18px', overflowWrap: 'anywhere', minWidth: 0 }}>
          {/* (i) opens what the detector is; "+" opens the full details of this result. */}
          <p className="t-caption c-mist" data-testid="engine-description" style={{ maxWidth: 'none' }}>{en.intro || 'No description is recorded for this engine.'}</p>
          <details className="engine-more" data-testid="engine-more" onToggle={(e) => setMore(e.currentTarget.open)}>
          <summary className="t-caption c-ash" style={{ cursor: 'pointer', listStyle: 'none', display: 'inline-flex', alignItems: 'center', gap: 8, padding: '4px 0' }} aria-label={`${more ? 'Hide' : 'Show'} the details of this result`}>
            <span aria-hidden="true" style={{ display: 'inline-grid', placeItems: 'center', width: 20, height: 20, borderRadius: 999, border: '1.5px solid currentColor', fontSize: 15, lineHeight: 1, fontWeight: 700 }}>{more ? '−' : '+'}</span>
            <span>{more ? 'Less' : 'Details of this result'}</span>
          </summary>
          <div style={{ display: 'grid', gap: 8, paddingTop: 8 }}>
          {en.note && <p className="t-caption c-mist" style={{ maxWidth: 'none' }}>{en.note}</p>}
          {en.reason && en.verdict === 'INCONCLUSIVE' && <p className="t-caption c-ash">Reason: {REASONS[en.reason] ?? en.reason}.</p>}
          {en.anomalies?.length > 0 && (
            <div style={{ display: 'grid', gap: 6, marginTop: 4 }}>
              <p className="t-label-sm c-ash">Anomalies reported (observations about the file, not a verdict)</p>
              <ul className="t-caption c-mist" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
                {en.anomalies.map((a) => <li key={a}>{a}</li>)}
              </ul>
            </div>
          )}
          {en.observed?.length > 0 && <p className="t-caption c-ash">Observed: {en.observed.join(' · ')}</p>}
          {en.raw !== null && (
            <p className="t-caption c-ash">
              Raw engine output {en.raw.toFixed(2)}
              {hide(en.rawLabel || DEFAULT_RAW_LABEL) ? ' (see the shared note for this group).' : `: ${en.rawLabel || DEFAULT_RAW_LABEL}`}
            </p>
          )}
          {en.warnings.map((w) => <p key={w} className="t-caption c-amber">⚠ {w}</p>)}
          {own.length > 0 && <Limitations items={own} />}
          {en.evidenceItems?.length > 0 && (
            <details>
              <summary className="t-caption c-ash" style={{ cursor: 'pointer' }}>Evidence reported by this engine ({en.evidenceItems.length})</summary>
              <ul className="t-caption c-mist" style={{ margin: '8px 0 0', paddingLeft: 18, display: 'grid', gap: 2 }}>
                {en.evidenceItems.map((e, i) => <li key={i}>{e.metric ?? e.label}{e.start_s !== undefined ? ` @ ${e.start_s}–${e.end_s} s` : ''}: {String(e.value)}</li>)}
              </ul>
            </details>
          )}
          {en.family && (
            <p className="t-caption c-ash" data-testid="engine-family">
              Training-data family: {en.family.label} ({en.family.training_data}). Engines of one family share training data, so they are not separate witnesses.
              {en.weights ? ` Weights: ${en.weights.source}. Licence: ${en.weights.licence}.` : ''}{en.modelHash ? ` Weights SHA-256: ${en.modelHash}.` : ''}
            </p>
          )}
          {en.version && <p className="t-caption c-ash">Version: {en.version}</p>}
          {typeof en.durationMs === 'number' && <p className="t-caption c-ash">Ran in {(en.durationMs / 1000).toFixed(1)} s.</p>}
          </div>
          </details>
        </div>
      </details>
    </li>
  );
}

const NO_VOTE = 'These are separate reports, not a vote: no engine overrules another, nothing is averaged, and the number of engines on either side is not a measure of certainty (several engines share training data). Families are listed, not engines.';

function disagreementParts(report, d) {
  // Families (shared training data), not engines: engines of one family are not separate witnesses. Older reports
  // without family lists fall back to the engine labels.
  const label = (id) => report.findings.find((f) => f.engine_id === id)?.label ?? id;
  const list = (families, ids) => (families ?? (ids ?? []).map(label)).join('; ');
  return {
    detected: list(d.detected_families, d.detected),
    notDetected: list(d.not_detected_families, d.not_detected),
    inconclusive: list(d.inconclusive_families, d.inconclusive),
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
    <div role="note" aria-label="Engine disagreement" style={{ borderLeft: '2px solid var(--color-saffron-spark)', paddingLeft: 14, display: 'grid', gap: 6, marginBottom: 'var(--spacing-24)' }}>
      {items.map((d) => {
        const p = disagreementParts(report, d);
        return (
          <p key={d.domain} className="t-caption" style={{ maxWidth: 'none' }}>
            <b>{d.note}</b> ({d.domain}). DETECTED: {p.detected}. NOT DETECTED: {p.notDetected}.{p.inconclusive ? ` INCONCLUSIVE: ${p.inconclusive}.` : ''}{' '}
            <span className="c-ash">{NO_VOTE}</span>
          </p>
        );
      })}
    </div>
  );
}

export function Results({ report, frames, frameSrc, wave, rows, summary, filename, durationS, videoUrl, recorded, sample, onRestart }) {
  const canvas = useRef(null);
  const video = useRef(null);
  const [analyst, setAnalyst] = React.useState(null);
  // Background only on the results page: it rotates, and does not react to the pointer.
  useBrain(canvas, { spin: 0.08, interactive: false, hover: false, frames: [{ x: 0.1, y: 0, scale: 1.1, dim: 0.22 }] });

  return (
    <>
      <canvas id="stage" ref={canvas} aria-hidden="true" />
      <div className="shell page" style={{ paddingBottom: 'var(--spacing-120)', paddingTop: 80 }}>
        <main className="report" style={{ paddingTop: 'var(--spacing-60)' }}>
          <aside className="report-aside" style={{ minWidth: 0 }}>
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
            {report.summary?.coverage_note && <p className="t-caption c-ash" style={{ marginTop: 'var(--spacing-12)', maxWidth: 380 }}>{report.summary.coverage_note}</p>}
            {recorded && <RecordedBanner sample={sample} />}
            <div className="report-actions">
              <button type="button" className="btn-primary"
                onClick={() => downloadPdf({ rows, filename, durationS, video: video.current, summary, disagreements: disagreementTexts(report), analyst })}>
                <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M10 3v9m0 0-3.5-3.5M10 12l3.5-3.5M4 15.5h12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                Download PDF report
              </button>
              <a href="/" className="btn-outline" onClick={(e) => { e.preventDefault(); onRestart(); }}>Analyze another clip</a>
            </div>
            <DownloadLinks report={report} recorded={recorded} />
            <nav aria-label="Jump to engine group" style={{ marginTop: 'var(--spacing-24)', display: 'flex', flexWrap: 'wrap', gap: '6px 14px' }}>
              {(report.groups ?? []).filter((g) => !DISPLAY_DOMAIN[g.domain] && rows.some((r) => hasResult(r) && displayDomain(r) === g.domain)).map((g) => (
                <a key={g.domain} href={`#group-${g.domain}`} className="t-caption c-mist"
                  onClick={(e) => { e.preventDefault(); document.getElementById(`group-${g.domain}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
                  {g.title}
                </a>
              ))}
            </nav>
          </aside>
          <section aria-live="polite" style={{ minWidth: 0 }}>
            <Disagreements report={report} />
            <Groups rows={rows.filter(hasResult)} report={report} />
            <OtherEngines rows={rows.filter((r) => !hasResult(r))} report={report} />
            <AnalystSummary report={report} recorded={recorded} onResult={setAnalyst} />
            <ContextPanel context={report.context} recorded={recorded} />
            <SemanticPanel semantic={report.semantic} recorded={recorded} />
            {frames?.frames?.length > 0 && (
              <details className="media-collapse" style={{ marginTop: 'var(--spacing-30)' }}>
                <summary className="t-label c-amber" style={{ cursor: 'pointer' }}>Sampled frames ({frames.frames.length})</summary>
                <FrameStrip frames={frames} srcFor={frameSrc} />
              </details>
            )}
            {wave?.has_audio && wave.peaks?.length > 0 && (
              <details className="media-collapse" style={{ marginTop: 'var(--spacing-18)' }}>
                <summary className="t-label c-amber" style={{ cursor: 'pointer' }}>Audio waveform</summary>
                <Waveform wave={wave} />
              </details>
            )}
            <RunStatus report={report} />
            <AuditPanel report={report} />
          </section>
        </main>
      </div>
    </>
  );
}
