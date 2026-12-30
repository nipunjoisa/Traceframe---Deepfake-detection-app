import React, { useState } from 'react';
import { checkClaim, startNews } from './api.js';
import { ContextPanel } from './Context.jsx';

// What the video shows and says, as described by Gemini. Context only: it is not a detection engine, it has no outcome,
//. Every string here passed the server's validator.
const INTENT_TEXT = {
  news_report: 'News report', interview_or_speech: 'Interview or speech', commentary: 'Commentary', advertisement: 'Advertisement',
  entertainment_or_parody: 'Entertainment or parody', instructional: 'Instructional', personal_or_social: 'Personal or social media', unclear: 'Unclear',
};
const NAME_SOURCE_TEXT = { on_screen_text: 'named in on-screen text', spoken_in_video: 'named in the speech' };
const STATUS_TEXT = {
  not_requested: 'Not requested for this upload (the Gemini box was not ticked).',
  out_of_range: null,
  failed: null,
  rejected: null,
};

function Section({ title, children }) {
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <p className="t-label-sm c-ash">{title}</p>
      {children}
    </div>
  );
}

function FactCheckButton({ claim }) {
  const [state, setState] = useState({ kind: 'idle' });
  async function run() {
    setState({ kind: 'loading' });
    try { setState({ kind: 'done', out: await checkClaim(claim) }); } catch (e) { setState({ kind: 'error', message: e.message }); }
  }
  if (state.kind === 'idle') return <button type="button" className="btn-outline" style={{ padding: "8px 16px", fontSize: 12 }} onClick={run}>Published fact checks</button>;
  if (state.kind === 'loading') return <span className="t-caption c-mist" role="status">Searching published fact checks…</span>;
  if (state.kind === 'error') return <span className="t-caption c-amber">{state.message}</span>;
  const { out } = state;
  return (
    <div className="t-caption" data-testid="claim-fact-check" data-status={out.status} style={{ display: 'grid', gap: 2 }}>
      {out.claim_checks?.map((c, i) => (
        <span key={i} className="c-mist">{c.text}{c.claimant ? ` (claimant: ${c.claimant})` : ''}{c.reviews?.[0]?.textualRating ? `: rated “${c.reviews[0].textualRating}” by ${c.reviews[0].publisher?.name ?? 'a fact-checker'}` : ''}</span>
      ))}
      {!(out.status === 'OK' && out.claim_checks?.length) && <span className={out.status === 'NO_RESULTS' || out.status === 'NOT_CONFIGURED' ? 'c-ash' : 'c-amber'}>{out.message}</span>}
    </div>
  );
}

export function SemanticPanel({ semantic, recorded = false }) {
  const [search, setSearch] = useState(null); // { query, job }
  const [searchError, setSearchError] = useState(null);
  if (!semantic || semantic.status === 'not_configured') return null;
  const r = semantic.result;

  async function searchNews(query) {
    setSearchError(null);
    try { setSearch({ query, job: await startNews(query) }); } catch (e) { setSearchError(e.message); }
  }

  return (
    <section className="engine-row" data-testid="semantic-panel" data-status={semantic.status} aria-label="What the video shows and says" style={{ marginTop: 'var(--spacing-30)', borderStyle: 'dashed', display: 'grid', gap: 14 }}>
      <div style={{ display: 'grid', gap: 4 }}>
        <p className="t-label-sm c-ash">Context · not a detection engine · AI-generated (Google Gemini)</p>
        <h2 className="t-h2xs">What the video shows and says</h2>
      </div>
      {semantic.status !== 'ok' && <p className={`t-caption ${semantic.status === 'not_requested' ? 'c-ash' : 'c-amber'}`} role="status">{STATUS_TEXT[semantic.status] ?? semantic.message}</p>}
      {r && (
        <>
          <p className="t-body c-mist" style={{ maxWidth: 'none' }}>{r.summary}</p>
          <Section title="Setting">
            <p className="t-caption c-mist">Place: {r.setting.place || 'not evident'}{r.setting.place_basis ? ` (${r.setting.place_basis})` : ''}</p>
            <p className="t-caption c-mist">Time: {r.setting.time || 'not evident'}{r.setting.time_basis ? ` (${r.setting.time_basis})` : ''}</p>
          </Section>
          <Section title="Type of video">
            <p className="t-caption c-mist">{INTENT_TEXT[r.intent]}{r.intent_basis ? `: ${r.intent_basis}` : ''}</p>
          </Section>
          {r.people.length > 0 && (
            <Section title="People (described, never named from their face)">
              <ul className="t-caption c-mist" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
                {r.people.map((p, i) => <li key={i}>{p.description}{p.named_as ? ` — ${NAME_SOURCE_TEXT[p.name_source]} as “${p.named_as}”` : ''}</li>)}
              </ul>
            </Section>
          )}
          {(r.speech.gist || r.speech.language) && (
            <Section title="Speech">
              <p className="t-caption c-mist">{r.speech.language ? `${r.speech.language}. ` : ''}{r.speech.gist}</p>
            </Section>
          )}
          {r.claims.length > 0 && (
            <Section title="Claims made in the video">
              <ul className="t-caption c-mist" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 10 }}>
                {r.claims.map((c, i) => (
                  <li key={i} data-testid="semantic-claim" style={{ display: 'grid', gap: 4 }}>
                    <span>“{c.text}” <span className="c-ash">· {c.speaker} · {c.timestamp}</span></span>
                    {c.checkable && !recorded && <FactCheckButton claim={c.text.slice(0, 250)} />}
                  </li>
                ))}
              </ul>
            </Section>
          )}
          {r.on_screen_text.length > 0 && (
            <Section title="On-screen text">
              <p className="t-caption c-mist">{r.on_screen_text.map((t) => `“${t}”`).join(' · ')}</p>
            </Section>
          )}
          {r.contradictions.length > 0 && (
            <Section title="Inconsistencies inside the video">
              <ul className="t-caption c-amber" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
                {r.contradictions.map((c, i) => <li key={i}>{c.description} <span className="c-ash">({c.timestamps})</span></li>)}
              </ul>
            </Section>
          )}
          {r.search_queries.length > 0 && !recorded && (
            <Section title="Look it up">
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {r.search_queries.map((q) => <button key={q} type="button" className="btn-outline" style={{ padding: "8px 16px", fontSize: 12 }} onClick={() => searchNews(q)}>Search the news: {q}</button>)}
              </div>
              {searchError && <p className="t-caption c-amber">{searchError}</p>}
            </Section>
          )}
          {search && <ContextPanel key={search.job.id} title="News for this claim" context={{ query: search.query, status: 'SEARCH' }} initialJob={search.job} />}
          <p className="t-caption c-ash" style={{ borderLeft: '2px solid var(--color-saffron-spark)', paddingLeft: 14 }}>
            A description of the video, written by an AI model. It does not say whether the video is genuine, and it was not told any engine result or who any face looks like.
          </p>
        </>
      )}
      {semantic.audit && semantic.status !== 'not_requested' && (
        <details className="t-caption c-ash" data-testid="semantic-audit">
          <summary>Description audit (NOT part of the reproducible forensic record)</summary>
          <dl style={{ display: 'grid', gap: 4 }}>
            <dt>Model</dt><dd>{semantic.audit.model}</dd>
            <dt>Time</dt><dd>{semantic.audit.timestamp}</dd>
            <dt>Validation</dt><dd>{semantic.audit.validation.ok ? 'passed' : `rejected: ${semantic.audit.validation.errors.join('; ')}`}</dd>
            <dt>Instructions</dt><dd><pre style={{ whiteSpace: 'pre-wrap' }}>{semantic.audit.system_prompt}</pre></dd>
          </dl>
          <p>{semantic.audit.note}</p>
        </details>
      )}
    </section>
  );
}
