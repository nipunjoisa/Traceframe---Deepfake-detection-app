import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getLimits, requestAnalystSummary } from './api.js';

export const OVERALL_TEXT = {
  likely_manipulated: 'AI assessment: likely manipulated',
  likely_authentic: 'AI assessment: likely authentic',
  mixed_or_unclear: 'AI assessment: mixed or unclear',
};
const PROVIDER_NAME = { anthropic: 'Anthropic', nvidia: 'NVIDIA', ollama: 'Ollama' };

export function analystDisclosure(provider) {
  if (provider === 'ollama') return 'Runs on this computer. Nothing leaves it.';
  if (provider === 'stub') return 'Stub: canned text, nothing is sent anywhere.';
  return `Sends the engine results and the transcript to ${PROVIDER_NAME[provider] ?? provider}. No video or frames are sent.`;
}

function List({ title, items }) {
  if (!items?.length) return null;
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <p className="t-label-sm c-ash">{title}</p>
      <ul className="t-caption c-mist" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
        {items.map((item) => <li key={item}>{item}</li>)}
      </ul>
    </div>
  );
}

// Shown below the engine rows because it is written from them. Every string here passed the server's validator.
export function AnalystSummary({ report, recorded, onResult }) {
  const [config, setConfig] = useState(null);
  const [state, setState] = useState({ kind: 'idle' });
  const started = useRef(false);

  const run = useCallback(async () => {
    started.current = true;
    setState({ kind: 'loading' });
    onResult?.(null);
    try {
      const out = await requestAnalystSummary(report.analysis_id);
      if (out.status === 'ok') { setState({ kind: 'ok', out }); onResult?.(out); }
      else setState({ kind: out.status === 'unconfigured' ? 'unconfigured' : out.rejected ? 'rejected' : 'failed', out });
    } catch {
      setState({ kind: 'failed', out: null });
    }
  }, [report.analysis_id, onResult]);

  useEffect(() => {
    let alive = true;
    getLimits().then((l) => { if (alive && l.analyst_summary?.enabled) setConfig(l.analyst_summary); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  // Optional automatic mode (ANALYST_AUTO): still one call per report.
  // The NVIDIA provider sends the transcript to NVIDIA, so it needs the same per-upload opt-in as the video.
  const blocked = config?.provider === 'nvidia' && report.audit?.nvidia?.requested !== true;
  useEffect(() => {
    if (config?.auto && !blocked && report.analysis_id && !recorded && !started.current) run();
  }, [config, blocked, report.analysis_id, recorded, run]);

  if (!config || recorded || !report.analysis_id) return null;
  const { kind, out } = state;
  return (
    <section aria-label="AI analyst summary" data-testid="analyst-summary" data-state={kind} style={{ marginTop: 'var(--spacing-30)', display: 'grid', gap: 12 }}>
      <div style={{ display: 'grid', gap: 4 }}>
        <p className="t-label c-amber">AI analyst summary · AI-generated</p>
        <p className="t-caption c-ash">Written by an AI model from the engine results above. Separate from the evidence, and it changes no verdict.</p>
      </div>
      {blocked && <p className="t-caption c-ash" role="status">The NVIDIA analyst runs only for uploads where NVIDIA was ticked, because it sends the transcript to NVIDIA.</p>}
      {kind !== 'ok' && !blocked && (
        <div className="news-ai">
          <button type="button" className="btn-primary news-ai-button" disabled={kind === 'loading'} onClick={run}>
            <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M10 2.5 11.8 8.2 17.5 10l-5.7 1.8L10 17.5l-1.8-5.7L2.5 10l5.7-1.8z" fill="currentColor" /></svg>
            Generate AI analyst summary
          </button>
          <span className="t-caption c-ash">{analystDisclosure(config.provider)}</span>
        </div>
      )}
      {kind === 'loading' && <p className="t-caption c-mist" role="status">Writing the summary…</p>}
      {kind === 'unconfigured' && <p className="t-caption c-mist" role="status">No AI analyst is configured.</p>}
      {kind === 'failed' && <p className="t-caption c-amber" role="status">{out?.message ?? 'The AI analyst did not answer. Try again later.'}</p>}
      {kind === 'rejected' && <p className="t-caption c-amber" role="status">{out.message}.</p>}
      {kind === 'ok' && (
        <div className="engine-row" style={{ borderStyle: 'dashed' }}>
          {out.audit?.provider === 'stub' && <p className="t-caption c-amber" data-testid="analyst-stub-label" style={{ borderLeft: '2px solid var(--color-saffron-spark)', paddingLeft: 14 }}>STUB: canned text, not a real assessment</p>}
          <p><span className="t-caption c-mist" data-testid="analyst-overall" style={{ border: '1px solid var(--color-ash, #888)', borderRadius: 999, padding: '2px 10px' }}>{OVERALL_TEXT[out.result.overall]}</span></p>
          <p className="t-body c-mist" style={{ maxWidth: 'none' }}>{out.result.narrative}</p>
          <div style={{ display: 'grid', gap: 6 }}>
            <p className="t-label-sm c-ash">Reasons</p>
            <ul className="t-caption c-mist" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
              {out.result.reasons.map((r) => <li key={`${r.engine}${r.point}`}><b>{r.label}</b> ({r.outcome.replace('_', ' ')}): {r.point}</li>)}
            </ul>
          </div>
          <List title="Engine disagreement" items={out.result.disagreements} />
          <List title="Caveats" items={out.result.caveats} />
          <p className="t-caption c-ash" data-testid="analyst-footer">{out.footer}</p>
        </div>
      )}
      {out?.audit && (
        <details className="t-caption c-ash" data-testid="analyst-audit">
          <summary>AI analyst audit (NOT part of the reproducible forensic record)</summary>
          <dl style={{ display: 'grid', gap: 4 }}>
            <dt>Provider</dt><dd>{out.audit.provider}</dd>
            <dt>Model</dt><dd>{out.audit.model}</dd>
            <dt>Time</dt><dd>{out.audit.timestamp}</dd>
            <dt>Validation</dt><dd>{out.audit.validation.ok ? 'passed' : `rejected: ${out.audit.validation.errors.join('; ')}`}</dd>
            <dt>System prompt</dt><dd><pre style={{ whiteSpace: 'pre-wrap' }}>{out.audit.systemPrompt}</pre></dd>
            <dt>User prompt</dt><dd><pre style={{ whiteSpace: 'pre-wrap' }}>{out.audit.userPrompt}</pre></dd>
          </dl>
          <p>{out.audit.note}</p>
        </details>
      )}
    </section>
  );
}
