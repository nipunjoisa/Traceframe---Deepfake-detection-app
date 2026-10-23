import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

const h = (v) => String(v ?? '');

function App() {
  const [file, setFile] = useState(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [maxUploadMb, setMaxUploadMb] = useState(100);

  useEffect(() => {
    fetch('/api/v1/limits')
      .then((r) => r.json())
      .then((limits) => setMaxUploadMb(limits.max_upload_mb))
      .catch(() => {});
  }, []);

  async function submit(e) {
    e.preventDefault();
    if (!file) return;
    if (file.size > maxUploadMb * 1024 * 1024) {
      setStatus(`Error: File is too large: the upload limit is ${maxUploadMb} MB.`);
      return;
    }
    setBusy(true);
    setData(null);
    setStatus('Uploading…');
    try {
      const body = new FormData();
      body.append('file', file);
      body.append('query', query);
      const response = await fetch('/api/v1/analyses', { method: 'POST', body });
      const job = await response.json();
      if (!response.ok) throw Error(job.detail || 'Upload failed');
      for (let i = 0; i < 180; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        const state = await (await fetch(`/api/v1/analyses/${job.id}`)).json();
        setStatus(`Job ${job.id.slice(0, 8)} · ${state.status}`);
        if (state.status === 'FAILED') throw Error(state.error || 'Analysis failed');
        if (state.status === 'COMPLETED') {
          setData(await (await fetch(`/api/v1/analyses/${job.id}/results`)).json());
          setStatus('Analysis complete');
          break;
        }
      }
    } catch (e) {
      setStatus(`Error: ${e.message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header>
        <div className="brand">◈ Trace<span>Frame</span></div>
        <div className="sub">Deepfake Detection V2 · Layer 2</div>
      </header>
      <main>
        <span className="pill">FORENSIC RESEARCH PROTOTYPE · MERN</span>
        <h1>Analyze media.<br />Inspect the evidence.</h1>
        <p>
          A transparent forensic workspace. Independent engines, traceable metadata, provenance checks and
          external context — never a fabricated overall authenticity score.
        </p>
        <section className="panel">
          <h2>Start a video analysis</h2>
          <form onSubmit={submit}>
            <label className="drop">
              {file ? (
                <strong>{file.name}</strong>
              ) : (
                <>
                  <strong>Choose a video or drop one here</strong>
                  <span>MP4, MOV, MKV, WEBM, AVI · Up to {maxUploadMb} MB</span>
                </>
              )}
              <input type="file" accept="video/*,.mkv" onChange={(e) => setFile(e.target.files?.[0])} required />
            </label>
            <label className="field">
              External news / fact-check search (optional)
              <input
                value={query}
                maxLength="250"
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Example: flood in Bengaluru October 2026"
              />
            </label>
            <button disabled={busy}>{busy ? 'Analyzing…' : 'Analyze video →'}</button>
          </form>
          {status && <div className="status">{status}</div>}
        </section>
        <EngineStatus />
        {data && <Results data={data} />}
      </main>
      <footer>Academic project prototype · Results are not legal or scientific proof of authenticity · No fused verdict</footer>
    </>
  );
}

// A raw score is never shown as a calibrated confidence or percentage.
function scoreText(finding) {
  if (finding.confidence !== null) return `Calibrated confidence: ${finding.confidence.toFixed(2)}`;
  if (finding.raw_score !== null && finding.raw_score !== undefined) {
    return `Raw model score (uncalibrated): ${finding.raw_score.toFixed(2)}`;
  }
  return 'Confidence: none';
}

const STATUS_CLASS = {
  Live: 'live',
  'Adapter ready, service offline': 'offline',
  'Awaiting model/SDK': 'awaiting',
};

// Engine availability from the API's live health checks.
function EngineStatus({ initial = null }) {
  const [engines, setEngines] = useState(initial?.engines ?? null);
  const [checkedAt, setCheckedAt] = useState(initial?.checked_at ?? null);
  const [error, setError] = useState(null);

  async function refresh() {
    try {
      const body = await (await fetch('/api/v1/engines')).json();
      setEngines(body.engines);
      setCheckedAt(body.checked_at);
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  return (
    <section className="panel">
      <div className="line">
        <h2>Engine status</h2>
        <button type="button" className="small" onClick={refresh}>
          Refresh
        </button>
      </div>
      {error && <p>Could not load engine status: {error}</p>}
      {engines && (
        <table className="engines">
          <tbody>
            {engines.map((e) => (
              <tr key={e.id}>
                <td>
                  {e.label}
                  <br />
                  <small className="mono">{e.id}</small>
                </td>
                <td>
                  <span className={`status-badge ${STATUS_CLASS[e.status] ?? ''}`}>{e.status}</span>
                </td>
                <td>
                  <small>{e.detail}</small>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {checkedAt && <small>Checked at {new Date(checkedAt).toLocaleTimeString()} from live health checks.</small>}
    </section>
  );
}

const timestamp = (seconds) => (seconds === null ? '?' : `${seconds.toFixed(1)}s`);

function Transcript({ transcript }) {
  return (
    <div className="transcript">
      <small>
        Language: {transcript.language ?? 'unknown'}
        {transcript.language_probability !== null && ` (p=${transcript.language_probability})`}
      </small>
      {transcript.text ? <blockquote>{transcript.text}</blockquote> : <p>No speech recognised.</p>}
      {transcript.segments.length > 0 && (
        <ul>
          {transcript.segments.map((seg, i) => (
            <li key={i}>
              <span className="mono">
                [{timestamp(seg.start)}–{timestamp(seg.end)}]
              </span>{' '}
              {seg.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FindingCard({ finding }) {
  return (
    <article className="card">
      <div className="line">
        <h3>{finding.label}</h3>
        <b className="flag">{finding.status}</b>
      </div>
      <small className="mono">{finding.engine_id} · version: {finding.provenance.engine_version}</small>
      {finding.placeholder && <span className="tag">PLACEHOLDER</span>}
      {finding.caution && <span className="tag uncalibrated">UNCALIBRATED</span>}
      {finding.analysis_window && (
        <span className="tag uncalibrated">FIRST {finding.analysis_window.first_seconds} S ONLY</span>
      )}
      <p>{finding.notes}</p>
      {finding.caution && <p className="caution">⚠ {finding.caution}</p>}
      {finding.evidence?.transcript && <Transcript transcript={finding.evidence.transcript} />}
      {finding.evidence?.items?.length > 0 && (
        <ul>
          {finding.evidence.items.map((item, i) => (
            <li key={i}>{Object.entries(item).map(([k, v]) => `${k}: ${v}`).join(' · ')}</li>
          ))}
        </ul>
      )}
      <small>
        {finding.informational
          ? 'Informational · not a detection'
          : `${scoreText(finding)} · Calibration: ${finding.calibration} · ${finding.applicability}`}
      </small>
    </article>
  );
}

export function newsSourceText(context) {
  const at = context.news_retrieved_at && new Date(context.news_retrieved_at).toLocaleString();
  if (context.news_source === 'live') return `News results retrieved live from GDELT at ${at}.`;
  if (context.news_source === 'cache') return `Cached GDELT result, originally retrieved at ${at}.`;
  if (context.news_source === 'stale-cache') {
    return `Stale cached GDELT result from ${at}; GDELT could not be queried now.`;
  }
  return null;
}

function Results({ data }) {
  const id = data.analysis_id;
  const { context, audit } = data;
  const meta = audit.metadata;
  return (
    <section>
      <h2>Forensic results</h2>
      <div className="panel summary">
        <small>SUMMARY (qualitative, no fused score)</small>
        <h3>{data.summary.line}</h3>
        <p>{data.summary.coverage_note}</p>
        <small>
          Detected: {data.summary.counts.detected} · Not detected: {data.summary.counts.not_detected} ·
          Inconclusive: {data.summary.counts.inconclusive} of {data.summary.counts.total} engines
        </small>
      </div>
      <div className="panel">
        <div className="line">
          <h3>{data.open_set.label}</h3>
          <b className="flag">{data.open_set.status}</b>
        </div>
        {data.open_set.caution && <span className="tag uncalibrated">UNCALIBRATED</span>}
        <p>{data.open_set.notes}</p>
        {data.open_set.caution && <p className="caution">⚠ {data.open_set.caution}</p>}
        <small>
          State: {data.open_set.status} (open-set state, not a detection outcome) · Calibration:{' '}
          {data.open_set.calibration}
        </small>
      </div>
      {data.groups.map((group) => (
        <div className="panel" key={group.domain}>
          <h3>{group.title.toUpperCase()}</h3>
          {group.disagreement && (
            <p className="caution">
              ⚠ {group.disagreement.note} (DETECTED: {group.disagreement.detected.join(', ')}; NOT_DETECTED:{' '}
              {group.disagreement.not_detected.join(', ')})
            </p>
          )}
          {group.techniques.map((t) => (
            <div key={t.technique}>
              <small className="technique">{t.technique}</small>
              <div className="grid">
                {t.findings.map((f) => (
                  <FindingCard key={f.engine_id} finding={f} />
                ))}
              </div>
            </div>
          ))}
        </div>
      ))}
      {data.skipped.length > 0 && (
        <div className="panel">
          <h3>Skipped (structurally inapplicable)</h3>
          {data.skipped.map((s) => (
            <p key={s.engine_id}>
              <span className="mono">{s.engine_id}</span> — {s.reason}
            </p>
          ))}
        </div>
      )}
      <div className="panel">
        <h3>External context</h3>
        <p>Search status: {context.status}</p>
        {newsSourceText(context) && (
          <p>
            <small>{newsSourceText(context)}</small>
          </p>
        )}
        {context.errors.map((e) => (
          <p key={e} className={context.rate_limited ? 'caution' : undefined}>
            {context.rate_limited ? '⚠ ' : ''}
            <small>{e}</small>
          </p>
        ))}
        {context.articles.map((a) => (
          <p key={a.url}>
            <a href={a.url} target="_blank" rel="noreferrer">{a.title || a.url}</a> <small>{a.source}</small>
          </p>
        ))}
        <p>
          Adjudication: <b>{context.adjudication.verdict}</b> <span className="tag">PLACEHOLDER</span>
          <br />
          <small>{context.adjudication.notes}</small>
        </p>
      </div>
      <div className="panel">
        <h3>Media diagnostics (informational, not evidence)</h3>
        {data.diagnostics.map((d) => (
          <p key={d.id}>
            <b>{d.title}</b> {d.placeholder && <span className="tag">PLACEHOLDER</span>}
            <br />
            <small>{d.notes}</small>
          </p>
        ))}
      </div>
      <div className="panel">
        <h3>Audit (not a forensic signal)</h3>
        <div className="grid">
          {[
            ['Duration', `${meta.duration_seconds} s`],
            ['Resolution', `${meta.width} × ${meta.height}`],
            ['Frame rate', `${meta.fps} fps`],
            ['Video codec', meta.video_codec],
            ['Audio', meta.has_audio ? `Present (${meta.audio_codec})` : 'Absent'],
          ].map(([k, v]) => (
            <div className="card" key={k}>
              <small>{k}</small>
              <strong>{h(v)}</strong>
            </div>
          ))}
        </div>
        <p className="mono">SHA-256: {audit.file_sha256} · computed at {audit.hash_stage}</p>
        <small>{audit.notes}</small>
      </div>
      <div className="panel note">
        <b>Note:</b> {data.standing_note}
        <br />
        <small>{data.disclaimer}</small>
      </div>
      <div className="panel">
        <a href={`/api/v1/analyses/${id}/report.pdf`}>↓ Download PDF</a>{' '}
        <a href={`/api/v1/analyses/${id}/report.json`}>↓ Download JSON</a>
      </div>
    </section>
  );
}

export { EngineStatus, Results };

if (typeof document !== 'undefined') createRoot(document.getElementById('root')).render(<App />);
