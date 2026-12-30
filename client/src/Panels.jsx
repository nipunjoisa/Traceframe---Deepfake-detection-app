import React from 'react';
import { reportUrl } from './api.js';

const section = { marginTop: 'var(--spacing-60)', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 'var(--spacing-18)' };
const rule = { borderTop: '1px solid color-mix(in srgb, currentColor 18%, transparent)' };
const cell = { padding: '10px 0', minWidth: 0, overflowWrap: 'anywhere' };

const seconds = (ms) => (typeof ms === 'number' ? (ms < 950 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`) : '—');

// What actually happened when each engine was called, from the report's real execution data.
const completed = (f) => (f.execution ? f.execution.status === 'COMPLETED' : f.provenance?.engine_version !== 'not run');

function stateOf(f) {
  if (!f.execution && !f.placeholder) return { label: completed(f) ? 'Ran (older report: status not recorded)' : 'Did not run', tone: 'c-ash' };
  if (f.placeholder) return { label: 'Placeholder, not run', tone: 'c-ash' };
  if (f.inconclusive_reason === 'not_configured') return { label: 'Not configured', tone: 'c-ash' };
  if (f.inconclusive_reason === 'not_requested') return { label: 'Not requested', tone: 'c-ash' };
  switch (f.execution?.status) {
    case 'COMPLETED': return { label: 'Ran', tone: '' };
    case 'UNAVAILABLE': return { label: 'Unavailable', tone: 'c-ash' };
    case 'FAILED': return { label: 'Failed or timed out', tone: 'c-amber' };
    default: return { label: 'Ran', tone: '' };
  }
}

export function RunStatus({ report }) {
  const findings = report.findings;
  const ran = findings.filter((f) => completed(f) && !f.placeholder).length;
  // An optional engine with no key, or not ticked, is listed below but was never part of this run, so it is not counted.
  const expected = findings.filter((f) => !['not_configured', 'not_requested'].includes(f.inconclusive_reason)).length + report.skipped.length;
  return (
    <section style={section} aria-label="Engine run status">
      <details data-testid="run-status" style={{ display: 'grid', gap: 'var(--spacing-18)' }}>
      <summary style={{ cursor: 'pointer' }}>
        <span className="t-label c-amber">Run status</span>
        <span className="t-h2xs" style={{ marginLeft: 12 }}>{ran} of {expected} engines ran</span>
      </summary>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,3fr) minmax(0,2fr) minmax(0,1fr)', columnGap: 18 }}>
        {['Engine', 'State', 'Time'].map((h) => <p key={h} className="t-label-sm c-ash" style={{ paddingBottom: 8 }}>{h}</p>)}
        {findings.map((f) => {
          const s = stateOf(f);
          const reason = f.execution?.status === 'COMPLETED' ? null : f.notes;
          return (
            <React.Fragment key={f.engine_id}>
              <div style={{ ...rule, ...cell }}>
                <p className="t-caption">{f.label}</p>
                <p className="t-caption c-ash">{f.provenance?.engine_version}</p>
                {reason && <p className="t-caption c-ash">{reason}</p>}
              </div>
              <p className={`t-caption ${s.tone}`} style={{ ...rule, ...cell }}>{s.label}</p>
              <p className="t-caption" style={{ ...rule, ...cell }}>{f.execution?.status === 'COMPLETED' || f.execution?.status === 'FAILED' ? seconds(f.execution.duration_ms) : '—'}</p>
            </React.Fragment>
          );
        })}
        {report.skipped.map((s) => (
          <React.Fragment key={s.engine_id}>
            <div style={{ ...rule, ...cell }}>
              <p className="t-caption">{s.label}</p>
              <p className="t-caption c-ash">{s.reason}</p>
            </div>
            <p className="t-caption c-ash" style={{ ...rule, ...cell }}>Skipped</p>
            <p className="t-caption" style={{ ...rule, ...cell }}>—</p>
          </React.Fragment>
        ))}
      </div>
      <p className="t-caption c-ash">Time is wall-clock per engine, including transfer of the video to the engine. Engines run concurrently.</p>
      </details>
    </section>
  );
}

function Fact({ k, v, mono }) {
  return (
    <div style={{ minWidth: 0 }}>
      <dt className="t-label-sm c-ash">{k}</dt>
      <dd className="t-caption" style={{ margin: 0, overflowWrap: 'anywhere', fontFamily: mono ? 'ui-monospace, Menlo, monospace' : undefined }}>{v ?? '—'}</dd>
    </div>
  );
}

// Ingestion hash, ffprobe facts, and the versions / hashes / encoder build behind every finding.
export function AuditPanel({ report }) {
  const { audit } = report;
  const m = audit.metadata || {};
  const withRuntime = report.findings.filter((f) => f.runtime?.encoder_matches_reference !== undefined);
  return (
    <section style={section} aria-label="Audit">
      <details data-testid="audit" style={{ display: 'grid', gap: 'var(--spacing-18)' }}>
      <summary style={{ cursor: 'pointer' }}>
        <span className="t-label c-amber">Audit</span>
        <span className="t-h2xs" style={{ marginLeft: 12 }}>Provenance of this analysis</span>
      </summary>
      <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 'var(--spacing-18)', margin: 0 }}>
        <Fact k="Analysed" v={report.analyzed_at ? new Date(report.analyzed_at).toLocaleString() : null} />
        <Fact k="Analysis id" v={report.analysis_id} mono />
        <Fact k="Report schema" v={report.schema_version} />
        <Fact k="Duration" v={m.duration_seconds != null ? `${m.duration_seconds} s` : null} />
        <Fact k="Resolution" v={m.width ? `${m.width} × ${m.height}` : null} />
        <Fact k="Frame rate" v={m.fps ? `${m.fps} fps` : null} />
        <Fact k="Video codec" v={m.video_codec} />
        <Fact k="Audio" v={m.has_audio ? m.audio_codec : 'none'} />
        <Fact k="Size" v={m.size_bytes ? `${(m.size_bytes / 1048576).toFixed(2)} MB` : null} />
        {audit.gemini?.requested && <Fact k="Sent to Google (Gemini)" v={audit.gemini.sent ? `yes, at ${new Date(audit.gemini.sent_at).toLocaleString()}${audit.gemini.deleted === true ? '; deleted from Google afterwards' : audit.gemini.deleted === false ? '; delete request failed (Google deletes it within 48 hours)' : ''}` : 'no'} />}
        {audit.nvidia && <Fact k="Sent to NVIDIA" v={audit.nvidia.sent ? `yes, at ${new Date(audit.nvidia.sent_at).toLocaleString()}` : 'no'} />}
        {audit.nvidia?.grpc_statuses?.length > 0 && <Fact k="NVIDIA gRPC status" v={audit.nvidia.grpc_statuses.join(', then ')} mono />}
      </dl>
      <dl style={{ display: 'grid', gap: 'var(--spacing-12)', margin: 0 }}>
        <Fact k={`SHA-256 of the uploaded file (computed at ${audit.hash_stage})`} v={audit.file_sha256} mono />
        {audit.hashed_at && <Fact k="Hashed at" v={new Date(audit.hashed_at).toLocaleString()} />}
      </dl>
      <div>
        <p className="t-label-sm c-ash" style={{ marginBottom: 8 }}>Engine and model versions</p>
        {report.findings.filter(completed).map((f) => (
          <div key={f.engine_id} style={{ ...rule, padding: '10px 0' }}>
            <p className="t-caption">{f.label}</p>
            <p className="t-caption c-ash" style={{ overflowWrap: 'anywhere' }}>
              {f.provenance.engine_version} · wrapper {f.provenance.wrapper_version}{f.execution?.duration_ms != null ? ` · latency ${seconds(f.execution.duration_ms)}` : ''}
              {f.provenance.model_hash ? <> · checkpoint SHA-256 <span style={{ fontFamily: 'ui-monospace, Menlo, monospace' }}>{f.provenance.model_hash}</span></> : null}
            </p>
          </div>
        ))}
      </div>
      {withRuntime.map((f) => (
        <div key={f.engine_id} style={{ ...rule, padding: '10px 0', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 6, overflowWrap: 'anywhere' }}>
          <p className="t-label-sm c-ash">Encoder build · {f.label}</p>
          <p className="t-caption">
            Used: {f.runtime.ffmpeg ?? 'unknown'} / libx264 {f.runtime.libx264 ?? 'unknown'}. Reference: {f.runtime.reference_ffmpeg} / libx264 {f.runtime.reference_libx264}.{' '}
            <b>{f.runtime.encoder_matches_reference ? 'Matches the reference build.' : 'Does not match the reference build; scores may shift.'}</b>
          </p>
          <p className="t-caption c-ash">
            Device {f.runtime.device} · recipe {f.runtime.recipe} · torch {f.runtime.torch} · open_clip {f.runtime.open_clip} · called via {f.runtime.called_via}
            {f.runtime.sidecar_sha256 ? <> · temperature-scaling sidecar SHA-256 <span style={{ fontFamily: 'ui-monospace, Menlo, monospace' }}>{f.runtime.sidecar_sha256}</span></> : null}
          </p>
        </div>
      ))}
      <p className="t-caption c-ash">{audit.notes}</p>
      {report.context_tier && <ContextTierRecord tier={report.context_tier} />}
      </details>
    </section>
  );
}

// Output of the optional context tier. Shown apart from the forensic record, with its model, prompt, time and raw response.
function ContextTierRecord({ tier }) {
  return (
    <div role="group" aria-label="Non-reproducible context output" style={{ borderLeft: '2px solid var(--color-saffron-spark)', paddingLeft: 14, display: 'grid', gap: 6 }}>
      <p className="t-label-sm c-amber">{tier.marker}</p>
      <p className="t-caption c-ash">Context tier (context only, never a detection)</p>
      <Fact k="Model identifier" v={tier.model_id ?? 'none'} mono />
      <Fact k="Provider" v={tier.provider} />
      <Fact k="Timestamp" v={tier.created_at ? new Date(tier.created_at).toLocaleString() : null} />
      <Fact k="Prompt" v={tier.prompt} />
      <Fact k="Raw response" v={tier.response} />
      {tier.error && <p className="t-caption c-amber">⚠ {tier.error}</p>}
    </div>
  );
}

export function DownloadLinks({ report, recorded }) {
  if (recorded || !report.analysis_id) {
    return <p className="t-caption c-ash" style={{ marginTop: 12 }}>Server downloads are available for live analyses only.</p>;
  }
  return (
    <p className="t-caption" style={{ marginTop: 12, display: 'flex', gap: 18, flexWrap: 'wrap' }}>
      <a href={reportUrl(report.analysis_id, 'json')} download>Download JSON report</a>
      <a href={reportUrl(report.analysis_id, 'pdf')} download>Download PDF (server copy)</a>
    </p>
  );
}
