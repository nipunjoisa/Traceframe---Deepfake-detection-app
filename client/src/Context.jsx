import React, { useEffect, useRef, useState } from 'react';
import { getLimits, getNews, getSummaryStatus, startNews, summariseNews } from './api.js';
import './design/news-window.css';

// News context. Context is not a detection engine: it never produces a verdict and is not part of the engine
// coverage count. Four states are always unmistakable: loading, results, empty (the source answered, found nothing)
// and failed (no source answered). A cached answer that is past its time limit is shown with a stale banner and is
// never presented as live. Headlines and links only: no article text is stored or summarised.
export const CONTEXT_STANDING_NOTE =
  'Context is not a detection engine and never produces DETECTED. Absence of news coverage is weak evidence, not evidence of fabrication: GDELT has known gaps for non-English and local news. Coverage does not show a clip is authentic either.';

export const NEWS_TERMS =
  'Headlines and links only: no article text is stored or summarised. Research prototype. GDELT: data from the GDELT Project (https://www.gdeltproject.org/). Google News RSS is made available by Google for personal, non-commercial use in a feed reader; this local research prototype shows headlines and links from it and can be run without it (NEWS_PROVIDERS=gdelt).';

const SOURCE_NOTE = { live: 'fetched live', cache: 'from the cache' };

// GDELT dates look like 20260826T004500Z; Google's arrive as ISO strings.
export function parseDate(value) {
  const g = /^(\d{4})(\d{2})(\d{2})T?(\d{2})?(\d{2})?(\d{2})?/.exec(String(value ?? ''));
  if (g && !String(value).includes('-')) return new Date(Date.UTC(+g[1], +g[2] - 1, +g[3], +(g[4] ?? 0), +(g[5] ?? 0), +(g[6] ?? 0)));
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function ageText(value, now = Date.now()) {
  const d = parseDate(value);
  if (!d) return '';
  const days = Math.floor((now - d.getTime()) / 86400000);
  if (days <= 0) return 'today';
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

export const SUMMARY_TITLE = 'AI-generated summary of headlines — not part of the forensic record';
export const SUMMARY_FOOTER = 'This describes what the listed headlines say. It does not verify any claim and says nothing about the video.';
export const RELEVANCE_CHIP = { relevant_found: 'Headlines match the search', partially_relevant: 'Related headlines only — none reports the claim', none_found: 'No related headlines', cannot_tell: 'Cannot tell' };
const PROVIDER_NAME = { anthropic: 'Anthropic', nvidia: 'NVIDIA', ollama: 'Ollama', stub: 'a stub (canned text)' };

export function summaryDisclosure(provider, n) {
  if (provider === 'ollama') return 'Runs on this computer. Nothing leaves it.';
  if (provider === 'stub') return 'Stub summariser: canned text, nothing is sent anywhere.';
  return `Sends your search text and these ${n} headlines to ${PROVIDER_NAME[provider] ?? provider}. No video or frames are sent.`;
}

// Turns "[2][3]" in a validated summary into buttons that scroll to and highlight the matching article.
function jumpTo(n) {
  const el = document.getElementById(`news-article-${n}`);
  if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.setAttribute('data-highlight', 'true');
  el.style.outline = '2px solid var(--color-saffron-spark)';
  el.style.outlineOffset = '4px';
  setTimeout(() => { el.removeAttribute('data-highlight'); el.style.outline = ''; }, 2500);
}
function Cited({ text }) {
  return text.split(/(\[\d+\])/).map((part, i) => {
    const m = /^\[(\d+)\]$/.exec(part);
    return m ? <button key={i} type="button" className="c-mist" style={{ background: 'none', border: 0, padding: '0 2px', cursor: 'pointer', textDecoration: 'underline' }} aria-label={`Show headline ${m[1]}`} onClick={() => jumpTo(m[1])}>{part}</button> : <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

function SummaryBox({ query, articles, config }) {
  const [state, setState] = useState({ kind: 'idle' });
  const sent = articles.filter((a) => a.title).slice(0, 10).map((a) => ({ title: a.title, source: a.source, date: a.date }));
  async function run() {
    setState({ kind: 'loading' });
    try {
      const out = await summariseNews(query, sent);
      if (out.status === 'ok') setState({ kind: 'ok', out });
      else setState({ kind: out.status === 'unconfigured' ? 'unconfigured' : out.rejected ? 'rejected' : 'failed', out });
    } catch {
      setState({ kind: 'failed', out: null });
    }
  }
  const { kind, out } = state;
  // Local model only: show whether it is loading, missing or not running before the person clicks.
  const [model, setModel] = useState(null);
  useEffect(() => {
    if (config.provider !== 'ollama') return undefined;
    let alive = true, timer;
    const poll = () => getSummaryStatus().then((s) => { if (!alive) return; setModel(s); if (s.state === 'warming') timer = setTimeout(poll, 2000); }).catch(() => {});
    poll();
    return () => { alive = false; clearTimeout(timer); };
  }, [config.provider]);
  const modelNote = model && model.state !== 'ready' && model.state !== 'idle' ? model : null;
  return (
    <div data-testid="news-summary" data-state={kind} style={{ display: 'grid', gap: 12 }}>
      <div className="news-ai">
        <button type="button" className="btn-primary news-ai-button" disabled={kind === 'loading' || !sent.length} onClick={run}>
          <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M10 2.5 11.8 8.2 17.5 10l-5.7 1.8L10 17.5l-1.8-5.7L2.5 10l5.7-1.8z" fill="currentColor" /></svg>
          Summarise with AI
        </button>
        <span className="t-caption c-ash">{summaryDisclosure(config.provider, sent.length)}</span>
      </div>
      {modelNote && kind === 'idle' && <p className={`t-caption ${modelNote.state === 'warming' ? 'c-mist' : 'c-amber'}`} role="status" data-testid="model-status" data-state={modelNote.state}>{modelNote.state === 'warming' ? 'Warming the local model… ' : ''}{modelNote.message}</p>}
      {kind === 'loading' && <p className="t-caption c-mist" role="status">{model?.state === 'idle' || model?.state === 'warming' ? 'Summarising the headlines… the local model is loading, so this first one can take a minute or two.' : 'Summarising the headlines…'}</p>}
      {kind === 'unconfigured' && <p className="t-caption c-mist" role="status">{(out?.message || 'No summariser is configured').replace(/\.?$/, '.')}</p>}
      {kind === 'failed' && <p className="t-caption c-amber" role="status">{out?.message || 'The summariser did not answer. Try again later.'}</p>}
      {kind === 'rejected' && <p className="t-caption c-amber" role="status">The summary could not be verified and is not shown. The model&apos;s answer did not pass our checks (the audit below says which).</p>}
      {kind === 'ok' && (
        <div className="engine-row" style={{ borderStyle: 'dashed' }}>
          <p className="t-label-sm c-ash">{SUMMARY_TITLE}</p>
          {out.audit?.provider === 'stub' && <p className="t-caption c-amber" data-testid="stub-label" style={{ borderLeft: '2px solid var(--color-saffron-spark)', paddingLeft: 14 }}>STUB: canned text, not a real summary</p>}
          <p><span className="t-caption c-mist" data-testid="relevance-chip" style={{ border: '1px solid var(--color-ash, #888)', borderRadius: 999, padding: '2px 10px' }}>{out.result.guard ? 'Cannot tell — headlines share terms with your search' : RELEVANCE_CHIP[out.result.relevance]}</span></p>
          <p className="t-body c-mist" style={{ maxWidth: 'none' }}><Cited text={out.result.summary} /></p>
          {out.result.gaps && <p className="t-caption c-ash">Not covered by these headlines: {out.result.gaps}</p>}
          {out.result.guard && <p className="t-caption c-amber" data-testid="guard-note">{out.result.guard.note}</p>}
          <p className="t-caption c-ash">{SUMMARY_FOOTER}</p>
        </div>
      )}
      {out?.audit && (
        <details className="t-caption c-ash" data-testid="summary-audit">
          <summary>Summary audit (NOT part of the reproducible forensic record)</summary>
          <dl style={{ display: 'grid', gap: 4 }}>
            <dt>Provider</dt><dd>{out.audit.provider}</dd>
            <dt>Model</dt><dd>{out.audit.model}</dd>
            <dt>Time</dt><dd>{out.audit.timestamp}</dd>
            {out.audit.guard && <><dt>Automatic check</dt><dd>Overrode the model value "{out.audit.guard.originalModelValue}" because the headlines share the terms {out.audit.guard.sharedTerms.join(', ')} with the search</dd></>}
            <dt>Validation</dt><dd>{out.audit.validation.ok ? 'passed' : `rejected: ${out.audit.validation.errors.join('; ')}`}</dd>
            <dt>System prompt</dt><dd><pre style={{ whiteSpace: 'pre-wrap' }}>{out.audit.systemPrompt}</pre></dd>
            <dt>User prompt</dt><dd><pre style={{ whiteSpace: 'pre-wrap' }}>{out.audit.userPrompt}</pre></dd>
            <dt>Raw response</dt><dd><pre style={{ whiteSpace: 'pre-wrap' }}>{out.audit.validation.ok ? out.audit.rawResponse : '(not shown: the response failed validation)'}</pre></dd>
          </dl>
          <p>{out.audit.note}</p>
        </details>
      )}
    </div>
  );
}

const safeUrl = (url) => (/^https?:\/\//i.test(String(url ?? '')) ? url : null);
const label = (t) => t.label ?? t.provider;
const REASON = { rate_limited: 'rate-limited', timeout: 'timed out', network: 'network error', cooling_down: 'cooling down after a rate limit', plain_text_reply: 'sent an error message', malformed_json: 'sent unreadable data', unexpected_reply: 'sent an unexpected reply' };

// One display model for both sources of truth: the stored report context and a live news job.
export function toView(context, job) {
  if (job?.state === 'running') return { kind: 'loading', provider: job.current_provider, tried: job.tried ?? [], query: context?.query };
  const r = job?.state === 'done' ? job.result : null;
  if (r) {
    const base = { query: job.query, provider: r.provider_label, articles: r.articles ?? [], fetchedAt: r.fetched_at, source: r.source, ageDays: r.age_days, tried: r.tried ?? job.tried ?? [], retryAfter: r.retry_after_s ?? 0, message: r.message };
    if (r.status === 'failed') return { ...base, kind: 'failed' };
    return { ...base, kind: r.status === 'empty' ? 'empty' : 'results' };
  }
  if (!context || context.status === 'NOT_REQUESTED') return { kind: 'none' };
  const base = { query: context.query, provider: context.provider_label ?? (context.news_source ? 'GDELT' : null), articles: context.articles ?? [], fetchedAt: context.news_retrieved_at, source: context.news_source, ageDays: context.age_days, tried: context.tried ?? [], retryAfter: context.retry_after_s ?? 0, message: context.errors?.[0] };
  if (context.status === 'PENDING') return { kind: 'loading', provider: null, tried: base.tried, query: base.query };
  // Reports from before the provider queue stored a failure as NO_RESULTS plus an error text: that is a failure.
  if (context.status === 'FAILED' || context.status === 'RATE_LIMITED' || (context.status === 'NO_RESULTS' && context.errors?.length)) return { ...base, kind: 'failed' };
  return { ...base, kind: context.status === 'NO_RESULTS' ? 'empty' : 'results' };
}

function Tried({ tried }) {
  if (!tried?.length) return null;
  return <p className="t-caption c-ash">Tried: {tried.map((t) => `${label(t)}${t.status === 'failed' ? ` (${REASON[t.reason] ?? 'no answer'})` : t.status === 'empty' ? ' (no matches)' : ' (answered)'}`).join(', ')}.</p>;
}

export function ContextPanel({ context, recorded = false, title = 'News context', initialJob = null }) {
  const [job, setJob] = useState(initialJob);
  const [elapsed, setElapsed] = useState(0);
  const [left, setLeft] = useState(0);
  const [error, setError] = useState(null);
  const [summaryConfig, setSummaryConfig] = useState(null);
  const startedAt = useRef(Date.now());
  const windowRef = useRef(null);
  const [windowOpen, setWindowOpen] = useState(false);

  // The page behind a modal window must not scroll.
  useEffect(() => {
    if (!windowOpen) return undefined;
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = before; };
  }, [windowOpen]);

  // Feature flag from the server: with it off nothing about the summary is rendered.
  useEffect(() => {
    let alive = true;
    getLimits().then((l) => { if (alive && l.news_summary?.enabled) setSummaryConfig(l.news_summary); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  const pendingId = !recorded && context?.status === 'PENDING' ? context.job_id : null;
  const polling = job?.state === 'running' || (!job && pendingId);
  const jobId = job?.id ?? pendingId;

  // Poll a running search every 1.5 s and count the seconds.
  useEffect(() => {
    if (!polling || !jobId) return undefined;
    startedAt.current = startedAt.current || Date.now();
    let alive = true;
    const tick = setInterval(() => setElapsed(Math.round((Date.now() - startedAt.current) / 1000)), 500);
    const poll = async () => {
      try {
        const next = await getNews(jobId);
        if (alive) setJob(next);
      } catch (e) {
        if (alive) { setError(e.message); setJob({ id: jobId, state: 'done', result: { status: 'failed', articles: [], tried: [], retry_after_s: 0, message: 'The news search is no longer available. Try again.' } }); }
      }
    };
    poll();
    const timer = setInterval(poll, 1500);
    return () => { alive = false; clearInterval(timer); clearInterval(tick); };
  }, [polling, jobId]);

  const view = toView(context, job);
  // The Retry button respects the server's queue spacing: it counts down from the seconds the server asked for.
  useEffect(() => {
    if (view.kind !== 'failed') return undefined;
    setLeft(view.retryAfter || 0);
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [view.kind, view.retryAfter, job?.id]);

  async function retry() {
    setError(null);
    startedAt.current = Date.now();
    setElapsed(0);
    try {
      setJob(await startNews(view.query, true));
    } catch (e) {
      setError(e.message);
    }
  }

  if (view.kind === 'none') return null;
  const stale = view.source === 'stale-cache';
  const headline = {
    loading: `Searching the news… ${elapsed} s${view.provider ? `, trying ${view.provider}` : ''}.`,
    results: `${view.articles?.length} ${view.articles?.length === 1 ? 'article' : 'articles'} from ${view.provider ?? 'the news source'} for “${view.query}”.`,
    empty: `The news source answered and found no matching articles${view.provider ? ` (${view.provider})` : ''} for “${view.query}”.`,
    failed: `${view.message ?? 'News sources did not answer.'}${left > 0 ? ` Retry in ${left} s.` : ''}`,
  }[view.kind];

  const count = view.articles?.length ?? 0;
  const launchStatus = {
    loading: `Searching the news… ${elapsed} s`,
    results: `${count} ${count === 1 ? 'article' : 'articles'} found${stale ? ' (older cached results)' : ''}`,
    empty: 'No matching articles found',
    failed: 'News sources did not answer',
  }[view.kind];

  return (
    <>
    <div className="news-launch" data-testid="news-launch">
      <button type="button" className="btn-outline" aria-haspopup="dialog" onClick={() => { windowRef.current?.showModal(); setWindowOpen(true); }}>{title}</button>
      <span className="t-caption c-mist" role="status">{launchStatus}</span>
      <span className="t-caption c-ash">Context, not a detection engine</span>
    </div>
    <dialog ref={windowRef} className="news-window" aria-label={`${title} window`} onClose={() => setWindowOpen(false)}
      onClick={(e) => { if (e.target === windowRef.current) windowRef.current.close(); }}>
    <section className="news-window-panel" aria-label={title} data-state={stale ? 'stale' : view.kind}>
      <header className="news-window-head">
        <div style={{ display: 'grid', gap: 6 }}>
          <p className="t-label-sm c-ash">Context · not a detection engine</p>
          <h2 className="t-h2xs">{title}</h2>
        </div>
        <button type="button" className="news-window-close" aria-label={`Close ${title.toLowerCase()}`} onClick={() => windowRef.current?.close()}>
          <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
        </button>
      </header>
      <div className="news-window-body">
      {stale && (
        <p className="t-caption c-amber" role="status" style={{ borderLeft: '2px solid var(--color-saffron-spark)', paddingLeft: 14 }}>
          Cached {view.ageDays} {view.ageDays === 1 ? 'day' : 'days'} ago ({view.provider ?? 'earlier search'}) — live sources unavailable. These are older results, not a live search.
        </p>
      )}
      <p className="t-body c-mist" role={view.kind === 'loading' ? 'status' : undefined} style={{ maxWidth: 'none' }}>{headline}</p>
      {view.kind === 'loading' && <Tried tried={view.tried} />}
      {(view.kind === 'results' || view.kind === 'empty') && view.fetchedAt && (
        <p className="t-caption c-ash">
          {stale ? 'Originally retrieved' : (SOURCE_NOTE[view.source] ?? 'Retrieved')} {new Date(view.fetchedAt).toLocaleString()}
          {view.source === 'cache' && view.ageDays ? `, ${view.ageDays} ${view.ageDays === 1 ? 'day' : 'days'} ago` : ''}.
        </p>
      )}
      {view.kind === 'empty' && <p className="t-caption c-ash">Long sentences rarely match: try two or three keywords.</p>}
      {view.kind === 'failed' && !recorded && (
        <p>
          <button type="button" className="btn-outline" disabled={left > 0} onClick={retry}>{left > 0 ? `Retry in ${left} s` : 'Retry'}</button>
        </p>
      )}
      {error && <p className="t-caption c-amber">⚠ {error}</p>}
      {view.kind === 'results' && (
        <ul className="t-caption" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 8 }}>
          {view.articles.map((a, i) => {
            const n = a.title ? view.articles.slice(0, i + 1).filter((x) => x.title).length : null;
            const href = safeUrl(a.url);
            const when = ageText(a.date);
            return (
              <li key={`${a.url}-${i}`} id={n && n <= 10 ? `news-article-${n}` : undefined}>
                {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="c-mist">{a.title || href}</a> : <span className="c-mist">{a.title || '(untitled)'}</span>}
                <span className="c-ash"> · {[a.source, when, `via ${a.provider_label ?? view.provider ?? 'news source'}`].filter(Boolean).join(' · ')}</span>
              </li>
            );
          })}
        </ul>
      )}
      {view.kind === 'results' && summaryConfig && !recorded && (
        <>
          <hr className="news-divider" data-testid="articles-divider" />
          <SummaryBox query={view.query} articles={view.articles} config={summaryConfig} />
        </>
      )}
      <hr className="news-divider" />
      {(context?.claim_checks?.length > 0 || context?.fact_check) && (
        <div className="t-caption c-mist" style={{ display: 'grid', gap: 4 }} data-testid="fact-check">
          <p className="t-label-sm c-ash">Published fact checks (Google)</p>
          {context.claim_checks?.map((c, i) => <p key={i}>{c.text}{c.claimant ? ` (claimant: ${c.claimant})` : ''}</p>)}
          {context.fact_check && !(context.fact_check.status === 'OK' && context.claim_checks?.length) && (
            <p className={context.fact_check.status === 'NO_RESULTS' || context.fact_check.status === 'NOT_CONFIGURED' ? 'c-ash' : 'c-amber'} data-testid="fact-check-status" data-status={context.fact_check.status}>{context.fact_check.message}</p>
          )}
        </div>
      )}
      {context?.adjudication && (
        <p className="t-caption c-ash">Claim adjudication: <b>{context.adjudication.verdict}</b> (placeholder: no adjudication model exists, so no claim is judged true or false).</p>
      )}
      <p className="t-caption c-ash" style={{ borderLeft: '2px solid var(--color-saffron-spark)', paddingLeft: 14 }}>{CONTEXT_STANDING_NOTE}</p>
      <p className="t-caption c-ash">{NEWS_TERMS}</p>
      </div>
    </section>
    </dialog>
    </>
  );
}
