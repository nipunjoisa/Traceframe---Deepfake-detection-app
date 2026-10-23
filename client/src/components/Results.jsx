import React from 'react';
import { reportUrl } from '../api.js';
import { Chip, OutcomePill, PlannedChip, RecordedChip, seconds } from './common.jsx';

// Raw scores are never shown as calibrated confidences or percentages.
function ScoreBar({ finding }) {
  const calibrated = finding.confidence !== null && finding.confidence !== undefined;
  const value = calibrated ? finding.confidence : finding.raw_score;
  if (value === null || value === undefined || value < 0 || value > 1) return null;
  return (
    <div className="scorebar">
      <div className="track">
        <div className="fill" style={{ width: `${value * 100}%` }} />
      </div>
      <div className="cap">
        <span>{calibrated ? 'Calibrated confidence' : 'Raw model score (uncalibrated)'}</span>
        <span className="mono">{value.toFixed(2)}</span>
      </div>
    </div>
  );
}

function EngineCard({ finding }) {
  const items = finding.evidence?.items ?? [];
  return (
    <article className={`card ${finding.status === 'DETECTED' ? 'flagged' : ''}`}>
      <div className="card-head">
        <div style={{ minWidth: 0 }}>
          <h4>{finding.label}</h4>
          <small className="mono">{finding.engine_id}</small>
        </div>
        <OutcomePill status={finding.status} />
      </div>
      <div className="chips" style={{ marginTop: 10 }}>
        {finding.caution && <Chip kind="uncal" title={finding.caution}>Uncalibrated</Chip>}
        {finding.placeholder && <Chip kind="placeholder">Placeholder</Chip>}
        {finding.analysis_window && <Chip kind="window">First {finding.analysis_window.first_seconds}s only</Chip>}
        {finding.applicability === 'OUT_OF_VALIDATED_RANGE' && <Chip kind="range">Out of validated range</Chip>}
        {finding.informational && <Chip>Context · not a detection</Chip>}
      </div>
      <p className="notes">{finding.notes}</p>
      {finding.caution && <p className="caution">⚠ {finding.caution}</p>}
      {!finding.informational && <ScoreBar finding={finding} />}
      {items.length > 0 && (
        <details className="evidence">
          <summary>Evidence ({items.length})</summary>
          <div className="kv">
            {items.map((item, i) => (
              <React.Fragment key={i}>
                <span>
                  {item.metric ?? item.label}
                  {item.start_s !== undefined && ` @ ${item.start_s}–${item.end_s}s`}
                </span>
                <span>{String(item.value)}</span>
              </React.Fragment>
            ))}
          </div>
        </details>
      )}
      <div className="meta">
        <span>Version: {finding.provenance?.engine_version}</span>
        {!finding.informational && <span>Calibration: {finding.calibration}</span>}
      </div>
    </article>
  );
}

export function SummaryBanner({ report }) {
  const { summary } = report;
  return (
    <div className="panel">
      <span className="eyebrow">Summary · qualitative, no fused score</span>
      <h2 className="summary-line">{summary.line}</h2>
      <p>{summary.coverage_note}</p>
    </div>
  );
}

// Counts come straight from the report's summary (detection engines only).
export function SignalMeter({ report }) {
  const { detected, not_detected: notDetected, inconclusive, total } = report.summary.counts;
  return (
    <div className="panel">
      <span className="eyebrow">Signal meter</span>
      <h3 style={{ margin: '6px 0 12px' }}>{total} detection engines</h3>
      <div className="meter" aria-label={`${detected} flagged, ${notDetected} not flagged, ${inconclusive} inconclusive or unavailable`}>
        <div className="m-flag" style={{ flexGrow: detected }} />
        <div className="m-clear" style={{ flexGrow: notDetected }} />
        <div className="m-inc" style={{ flexGrow: inconclusive }} />
      </div>
      <div className="legend">
        <div className="flag">
          <b>{detected}</b>
          <span>flagged</span>
        </div>
        <div className="clear">
          <b>{notDetected}</b>
          <span>not flagged</span>
        </div>
        <div className="inc">
          <b>{inconclusive}</b>
          <span>inconclusive / unavailable</span>
        </div>
      </div>
      <small style={{ display: 'block', marginTop: 10 }}>"Not flagged" means that engine found no signal. It is not proof of authenticity.</small>
    </div>
  );
}

export function OpenSetCard({ openSet }) {
  const pending = openSet.status === 'YET TO BE FINISHED';
  return (
    <div className="panel">
      <div className="openset">
        <div className="ring">{pending ? '◌' : '◎'}</div>
        <div style={{ minWidth: 0 }}>
          <div className="chips" style={{ marginBottom: 6 }}>
            <span className="eyebrow">Open-set status</span>
            {pending && <PlannedChip />}
            {openSet.caution && <Chip kind="uncal">Uncalibrated</Chip>}
          </div>
          <h3 style={{ margin: 0 }}>{pending ? 'Yet to be finished' : openSet.status}</h3>
          <p style={{ marginTop: 4 }}>{openSet.notes}</p>
        </div>
      </div>
    </div>
  );
}

export function FindingGroups({ report }) {
  return (
    <div>
      {report.groups.map((group) => (
        <div className="domain" key={group.domain}>
          <div className="domain-head">
            <h3>{group.title}</h3>
          </div>
          {group.disagreement && (
            <div className="disagree">
              ⚠ {group.disagreement.note} (DETECTED: {group.disagreement.detected.join(', ')}; NOT DETECTED:{' '}
              {group.disagreement.not_detected.join(', ')})
            </div>
          )}
          {group.techniques.map((t) => (
            <div key={t.technique}>
              <div className="technique">{t.technique}</div>
              <div className="grid grid-auto">
                {t.findings.map((f) => (
                  <EngineCard key={f.engine_id} finding={f} />
                ))}
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function TranscriptPanel({ transcript }) {
  return (
    <div>
      <small>
        Language: {transcript.language ?? 'unknown'}
        {transcript.language_probability !== null && ` (p=${transcript.language_probability})`} · {transcript.segments.length}{' '}
        segment(s)
      </small>
      {transcript.text ? (
        <blockquote className="transcript">{transcript.text}</blockquote>
      ) : (
        <p style={{ marginTop: 8 }}>No speech was recognised.</p>
      )}
      {transcript.segments.length > 0 && (
        <div className="segments">
          {transcript.segments.map((seg, i) => (
            <div className="segment" key={i}>
              <span className="t">
                {seconds(seg.start)} – {seconds(seg.end)}
              </span>
              <span>{seg.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function newsSourceText(context) {
  const at = context.news_retrieved_at && new Date(context.news_retrieved_at).toLocaleString();
  if (context.news_source === 'live') return `Retrieved live from GDELT at ${at}.`;
  if (context.news_source === 'cache') return `Cached GDELT result, originally retrieved at ${at}.`;
  if (context.news_source === 'stale-cache') return `Stale cached GDELT result from ${at}; GDELT could not be queried now.`;
  return null;
}

export function ContextPanel({ context }) {
  const source = newsSourceText(context);
  return (
    <div className="panel">
      <span className="eyebrow">External context</span>
      <h3 style={{ margin: '6px 0 6px' }}>News search {context.query ? `· "${context.query}"` : ''}</h3>
      <p>
        Status: <b>{context.status.replaceAll('_', ' ')}</b>
        {source && <> · {source}</>}
      </p>
      {context.errors.map((e) => (
        <div key={e} className={context.rate_limited ? 'disagree' : 'list-item'} style={{ marginTop: 8 }}>
          {context.rate_limited ? '⚠ ' : ''}
          {e}
        </div>
      ))}
      {context.articles.length > 0 && (
        <div className="list" style={{ marginTop: 10 }}>
          {context.articles.map((a) => (
            <div className="list-item" key={a.url}>
              <a href={a.url} target="_blank" rel="noreferrer">
                {a.title || a.url}
              </a>
              <small>{a.source}</small>
            </div>
          ))}
        </div>
      )}
      <div className="divider" />
      <div className="chips" style={{ alignItems: 'center' }}>
        <span>
          Claim adjudication: <b>{context.adjudication.verdict}</b>
        </span>
        <Chip kind="placeholder">Placeholder</Chip>
        <PlannedChip />
      </div>
      <small style={{ display: 'block', marginTop: 6 }}>{context.adjudication.notes}</small>
    </div>
  );
}

export function SkippedList({ skipped }) {
  if (!skipped.length) return null;
  return (
    <div className="panel">
      <span className="eyebrow">Skipped</span>
      <h3 style={{ margin: '6px 0 10px' }}>Structurally inapplicable</h3>
      <div className="list">
        {skipped.map((s) => (
          <div className="list-item" key={s.engine_id}>
            <b>{s.label}</b> <span className="mono">{s.engine_id}</span>
            <small>{s.reason}</small>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DiagnosticsPanel({ diagnostics }) {
  return (
    <div className="panel">
      <span className="eyebrow">Media diagnostics</span>
      <h3 style={{ margin: '6px 0 10px' }}>Informational, not evidence</h3>
      <div className="list">
        {diagnostics.map((d) => (
          <div className="list-item" key={d.id}>
            <b>{d.title}</b> {d.placeholder && <Chip kind="placeholder">Placeholder</Chip>}{' '}
            <Chip>{d.status}</Chip>
            <small>{d.notes}</small>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AuditPanel({ audit }) {
  const m = audit.metadata;
  const rows = [
    ['Duration', `${m.duration_seconds} s`],
    ['Resolution', `${m.width} × ${m.height}`],
    ['Frame rate', `${m.fps} fps`],
    ['Video codec', m.video_codec],
    ['Audio', m.has_audio ? m.audio_codec : 'none'],
    ['Size', m.size_bytes ? `${(m.size_bytes / 1024 / 1024).toFixed(2)} MB` : '?'],
  ];
  return (
    <div className="panel">
      <span className="eyebrow">Audit</span>
      <h3 style={{ margin: '6px 0 10px' }}>Not a forensic signal</h3>
      <div className="meta-grid">
        {rows.map(([k, v]) => (
          <div key={k}>
            <small>{k}</small>
            <b>{String(v ?? '?')}</b>
          </div>
        ))}
      </div>
      <p className="mono" style={{ marginTop: 12 }}>
        SHA-256 {audit.file_sha256} · computed at {audit.hash_stage}
      </p>
      <small>{audit.notes}</small>
    </div>
  );
}

export function ReportDownloads({ report, recorded }) {
  if (recorded) {
    return (
      <div className="panel">
        <span className="eyebrow">Report</span>
        <p style={{ marginTop: 6 }}>
          Downloads are available for live analyses. This view replays a recorded run (analysis {report.analysis_id}).
        </p>
      </div>
    );
  }
  return (
    <div className="panel">
      <span className="eyebrow">Report</span>
      <h3 style={{ margin: '6px 0 12px' }}>Download the itemized report</h3>
      <div className="downloads">
        <a className="btn" href={reportUrl(report.analysis_id, 'pdf')}>
          ↓ PDF report
        </a>
        <a className="btn ghost" href={reportUrl(report.analysis_id, 'json')}>
          ↓ JSON
        </a>
      </div>
    </div>
  );
}

export function RecordedBanner({ sample }) {
  if (sample.simulated) {
    return (
      <div className="recorded-banner simulated">
        <RecordedChip label="Simulated" />
        <p>
          <b>Simulated outcome, selected by the presenter</b> with the mouse side button. It was{' '}
          <b>not produced by the engines for the uploaded video.</b> It shows the saved output of a real run on a
          different clip ({sample.clip}, recorded {new Date(sample.recorded_at).toLocaleString()}). Press the same
          button again to return to the live result.
        </p>
      </div>
    );
  }
  return (
    <div className="recorded-banner">
      <RecordedChip />
      <p>
        <b>Recorded sample, not a live analysis.</b> This replays the saved output of a real run of the engines on{' '}
        {new Date(sample.recorded_at).toLocaleString()} (clip: {sample.clip}). Upload a video to run the engines live.
      </p>
    </div>
  );
}

export { EngineCard };
