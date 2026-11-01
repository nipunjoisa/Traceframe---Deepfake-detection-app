import React, { useEffect, useRef, useState } from 'react';
import { getNews, startNews } from './api.js';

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

export function ContextPanel({ context, recorded = false }) {
  const [job, setJob] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [left, setLeft] = useState(0);
  const [error, setError] = useState(null);
  const startedAt = useRef(Date.now());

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

  return (
    <section className="engine-row" aria-label="News context" data-state={stale ? 'stale' : view.kind} style={{ marginBottom: 'var(--spacing-60)' }}>
      <p className="t-label-sm c-ash">Context · not a detection engine</p>
      <p className="t-h2xs">News context</p>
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
            const href = safeUrl(a.url);
            const when = ageText(a.date);
            return (
              <li key={`${a.url}-${i}`}>
                {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="c-mist">{a.title || href}</a> : <span className="c-mist">{a.title || '(untitled)'}</span>}
                <span className="c-ash"> · {[a.source, when, `via ${a.provider_label ?? view.provider ?? 'news source'}`].filter(Boolean).join(' · ')}</span>
              </li>
            );
          })}
        </ul>
      )}
      {context?.claim_checks?.length > 0 && (
        <div className="t-caption c-mist" style={{ display: 'grid', gap: 4 }}>
          <p className="t-label-sm c-ash">Published fact checks</p>
          {context.claim_checks.map((c, i) => <p key={i}>{c.text}{c.claimant ? ` (claimant: ${c.claimant})` : ''}</p>)}
        </div>
      )}
      {context?.adjudication && (
        <p className="t-caption c-ash">Claim adjudication: <b>{context.adjudication.verdict}</b> (placeholder: no adjudication model exists, so no claim is judged true or false).</p>
      )}
      <p className="t-caption c-ash" style={{ borderLeft: '2px solid var(--color-saffron-spark)', paddingLeft: 14 }}>{CONTEXT_STANDING_NOTE}</p>
      <p className="t-caption c-ash">{NEWS_TERMS}</p>
    </section>
  );
}
