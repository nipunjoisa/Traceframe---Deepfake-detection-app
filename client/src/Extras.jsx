import React, { useEffect, useState } from 'react';
import { getEngines } from './api.js';

export const PROTOTYPE_DISCLAIMER = 'Academic research prototype · Results are not legal or scientific proof of authenticity · No combined score';

// Live health checks of every registered engine (restored from the first client). Refreshes every 30 s while open.
export function EngineStatus() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = () => getEngines().then((d) => { if (alive) { setData(d); setError(null); } }).catch((e) => { if (alive) setError(e.message); });
    load();
    const timer = setInterval(load, 30000);
    return () => { alive = false; clearInterval(timer); };
  }, []);
  // A hosted engine is listed below but not counted: it has no free health check, so it cannot be "live (health-checked)".
  const enabled = data?.engines.filter((e) => e.status !== 'Disabled by default' && !e.hosted) ?? [];
  const live = enabled.filter((e) => e.status === 'Live').length;
  return (
    <details className="fade" style={{ '--d': 3 }} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="t-label-sm c-ash" style={{ cursor: 'pointer' }}>
        {error ? 'Engine status unavailable' : data ? `${live} of ${enabled.length} engines live (health-checked)` : 'Checking engines…'}
      </summary>
      {open && data && (
        <ul className="t-caption c-mist" style={{ margin: '8px 0 0', paddingLeft: 18, display: 'grid', gap: 4 }}>
          {data.engines.map((e) => (
            <li key={e.id}><b>{e.label}</b> · {e.status}{e.status !== 'Live' && e.detail ? ` (${e.detail})` : ''}</li>
          ))}
        </ul>
      )}
      {open && error && <p className="t-caption c-amber">Could not reach the API: {error}</p>}
    </details>
  );
}

export function RecordedBanner({ sample }) {
  if (!sample) return null;
  return (
    <p className="t-caption c-amber" style={{ maxWidth: 380, marginTop: 'var(--spacing-12)' }}>
      <b>Recorded sample, not a live analysis.</b> This replays the saved output of a real run of the engines on {new Date(sample.recorded_at).toLocaleString()} (clip: {sample.clip}). Upload a clip to run the engines live.
    </p>
  );
}

export function TranscriptDetail({ transcript }) {
  if (!transcript || typeof transcript === 'string') return null;
  const segments = transcript.segments ?? [];
  const t = (s) => (typeof s === 'number' ? `${s.toFixed(1)} s` : '—');
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <p className="t-caption c-ash">
        Language: {transcript.language ?? 'unknown'}{typeof transcript.language_probability === 'number' ? ` (p=${transcript.language_probability})` : ''} · {segments.length} segment(s)
      </p>
      {segments.length > 0 && (
        <ul className="t-caption c-mist" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 2 }}>
          {segments.map((s, i) => <li key={i}>{t(s.start)} to {t(s.end)}: {s.text}</li>)}
        </ul>
      )}
    </div>
  );
}

export function DiagnosticsList({ diagnostics }) {
  if (!diagnostics?.length) return null;
  return (
    <section aria-label="Media diagnostics" style={{ marginTop: 'var(--spacing-30)', display: 'grid', gap: 8 }}>
      <p className="t-label c-amber">Media diagnostics</p>
      <p className="t-caption c-ash">Informational, not evidence.</p>
      <ul className="t-caption c-mist" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
        {diagnostics.map((d) => (
          <li key={d.id}><b>{d.title}</b> · {d.status}{d.placeholder ? ' · placeholder' : ''}: {d.notes}</li>
        ))}
      </ul>
    </section>
  );
}
