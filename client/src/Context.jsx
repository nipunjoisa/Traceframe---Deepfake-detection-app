import React from 'react';

// News context (GDELT, optional fact checks). Context is not a detection engine: it never produces a verdict
// and is not part of the engine coverage count. The standing text below is always shown.
export const CONTEXT_STANDING_NOTE =
  'Context is not a detection engine and never produces DETECTED. Absence of news coverage is weak evidence, not evidence of fabrication: GDELT has known gaps for non-English and local news. Coverage does not show a clip is authentic either.';

const SOURCE_LABEL = { live: 'fetched live', cache: 'served from cache', 'stale-cache': 'served from an expired cache entry' };

// GDELT dates look like 20260826T004500Z.
export function gdeltDate(value) {
  const m = /^(\d{4})(\d{2})(\d{2})/.exec(String(value ?? ''));
  return m ? `${m[1]}-${m[2]}-${m[3]}` : value || '';
}

const safeUrl = (url) => (/^https?:\/\//i.test(String(url ?? '')) ? url : null);

export function ContextPanel({ context }) {
  if (!context) return null;
  const { status, query, articles = [], news_source: source, news_retrieved_at: retrieved, errors = [], claim_checks: checks = [] } = context;
  let headline;
  if (status === 'NOT_REQUESTED') headline = 'No claim text was entered, so no news search was run.';
  else if (status === 'RATE_LIMITED') headline = 'The news search was rate-limited, so no articles could be retrieved.';
  else if (articles.length) headline = `${articles.length} ${articles.length === 1 ? 'article' : 'articles'} found for “${query}”.`;
  else headline = `No articles were returned for “${query}”.`;
  return (
    <section className="engine-row" aria-label="News context" style={{ marginBottom: 'var(--spacing-60)' }}>
      <p className="t-label-sm c-ash">Context · not a detection engine</p>
      <p className="t-h2xs">News context (GDELT)</p>
      <p className="t-body c-mist" style={{ maxWidth: 'none' }}>{headline}</p>
      {source && retrieved && (
        <p className="t-caption c-ash">Results {SOURCE_LABEL[source] ?? source}; retrieved {retrieved}.</p>
      )}
      {articles.length > 0 && (
        <ul className="t-caption" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 8 }}>
          {articles.map((a, i) => {
            const href = safeUrl(a.url);
            return (
              <li key={`${a.url}-${i}`}>
                {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="c-mist">{a.title || href}</a> : <span className="c-mist">{a.title || '(untitled)'}</span>}
                <span className="c-ash"> · {[a.source, gdeltDate(a.date)].filter(Boolean).join(' · ')}</span>
              </li>
            );
          })}
        </ul>
      )}
      {checks.length > 0 && (
        <div className="t-caption c-mist" style={{ display: 'grid', gap: 4 }}>
          <p className="t-label-sm c-ash">Published fact checks</p>
          {checks.map((c, i) => <p key={i}>{c.text}{c.claimant ? ` (claimant: ${c.claimant})` : ''}</p>)}
        </div>
      )}
      {errors.map((e) => <p key={e} className="t-caption c-amber">⚠ {e}</p>)}
      {context.adjudication && (
        <p className="t-caption c-ash">Claim adjudication: <b>{context.adjudication.verdict}</b> (placeholder: no adjudication model exists, so no claim is judged true or false).</p>
      )}
      <p className="t-caption c-ash" style={{ borderLeft: '2px solid var(--color-saffron-spark)', paddingLeft: 14 }}>{CONTEXT_STANDING_NOTE}</p>
    </section>
  );
}
