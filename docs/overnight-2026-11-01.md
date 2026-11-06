> DeMamba was later removed from the project by the owner on 6 Nov 2026.

> Whisper was later removed from the project by the owner (completed 6 Nov 2026).

# Session log, 1 Nov 2026 (branch layer2-overnight-2026-10-30, started at 5bb4a9b)

## Decisions taken
- Item 0: the diagnosis is in `docs/news-retrieval-diagnosis.md` (GDELT answers this IP with HTTP 429 plain text after 11 to 15 s; one failing search causes 2 upstream requests 5.0 s apart; no queue; the user's failing queries were sentences). I made the GDELT URL configurable (`GDELT_URL`) so the request count could be measured against a local mock; the live database was not touched (throwaway API on port 8010 with scratch database `traceframe_scratch`, since dropped).
- Provider terms (checked from the providers' own pages today):
  - GDELT (`gdeltproject.org/about.html`): "all datasets released by the GDELT Project are available for unlimited and unrestricted use for any academic, commercial, or governmental use of any kind without fee ... any use or redistribution of the data must include a citation to the GDELT Project and a link to this website (https://www.gdeltproject.org/)". So the panel footer cites GDELT with that link.
  - Google News RSS (the feed's own `<copyright>` text): "This XML feed is made available solely for the purpose of rendering Google News results within a personal feed reader for personal, non-commercial use. Any other use of the feed is expressly prohibited." **This is a restriction, and a demo app showing headlines is not clearly a "personal feed reader".** I implemented the fallback as instructed because it is the only keyless source that verifiably answers from this machine, but: it is a single-user local research prototype, non-commercial, headlines and links only (no article text stored or summarised, descriptions are discarded), the terms are quoted on the panel footer, and it can be switched off with `NEWS_PROVIDERS=gdelt`. Your call whether to keep it on for the examiners' demo; I have left it on by default, as the brief asked.

## 1. Provider queue and backoff (done) — `server/src/news.js`
- Provider interface `search(query) -> {status: ok|empty|failed, articles[], provider, fetchedAt, failureReason?}`. **empty** only for a valid, parseable zero-result reply (GDELT `{}` or `{"articles":[]}`; a Google RSS feed with no items). **failed** for timeout, HTTP 429, a plain-text reply (including a plain-text rate limit answered with HTTP 200), malformed JSON or data, unexpected HTML, or a network error. Failed is never mapped to empty. The response body is read as text and must be JSON (GDELT) or RSS (Google) before it counts.
- One queue per provider: one request in flight, at least 6 s between request starts (`NEWS_MIN_SPACING_MS`), identical in-flight queries share one upstream call, `Retry-After` honoured, 20 s timeout (`NEWS_TIMEOUT_MS`). After a rate limit the provider cools down for 60 s (`NEWS_COOLDOWN_MS`) and later searches skip it and go straight to the fallback (the cooldown also pushes the queue's next start out). At most 2 retries per search with exponential backoff (6 s, 12 s), only after retryable failures (rate limit, timeout, network); plain-text or malformed replies are not retried. A 75 s deadline bounds a search.
- Fan-out fixed (step 0): there was none to fix on the client; on the server the unqueued retry that doubled every failing search is replaced by the capped, spaced retries above, and there is now one shared queue so concurrent searches cannot break the 5 s limit by themselves.
- Searches are asynchronous jobs: `POST /api/v1/news` (starts or joins) and `GET /api/v1/news/:id` (current provider, who was tried, result). The analysis no longer waits on slow news: it waits up to `NEWS_ANALYSIS_WAIT_MS` (4 s); a cached or fast answer lands in the report, otherwise the report is `PENDING` with a job id, the panel polls, and the final result is written back into the stored report so PDF and JSON carry it.
- Tests (`server/test/news.test.js`, mocked providers and a fake clock): 429 plain text, 200 plain-text rate limit, timeout, network error, malformed JSON, valid empty, concurrent identical queries (one upstream call), spacing (starts at 0, 6, 12 s), one in flight, Retry-After and cooldown delays, retry cap, no retry for plain-text replies.

## 2. Second source (done)
- Google News RSS (`https://news.google.com/rss/search?q=...`): the only keyless source I verified answering from this machine (HTTP 200, 1.2 s, 100 items). Parses title, link, source name and date; the `<description>` is ignored; " - Source" is stripped from titles. Same interface and queue discipline. Order is `NEWS_PROVIDERS` (default `gdelt,google_news_rss`); the fallback runs when the earlier provider **failed**, never when it answered empty. Every article carries its provider; the panel shows it in the header and on every line. Terms are in the decisions at the top and on the panel footer.

## 3. Stale-while-error cache (done)
- Cache keys are normalised (case, whitespace, quotes, punctuation) and entries store provider and `fetchedAt`; old GDELT-only entries are read as real GDELT answers. Fresh TTL 7 days (`NEWS_CACHE_TTL_HOURS`), 1 day for a genuine empty. Failed results and plain-text bodies are never written (tested). If every live provider fails and any entry exists, it is served past its TTL labelled `stale-cache` with its age; it is never presented as live.
- `npm run warm-news` (`scripts/warm-news.mjs`): sequential, 6 s spacing through the queue, resumable (fresh entries are skipped), tries both providers, prints a per-query table. Ran it; result:

| query | result | provider | articles | from | seconds |
|---|---|---|---|---|---|
| Football Manchester United | ok | GDELT | 6 | cache (30 Oct) | 0.0 |
| Nancy Reagan | ok | GDELT | 6 | cache (30 Oct) | 0.0 |
| Taylor Swift | ok | GDELT | 6 | cache (30 Oct) | 0.0 |
| OpenAI | ok | GDELT | 6 | cache (30 Oct) | 0.0 |
| Champions League | ok | GDELT | 6 | cache (30 Oct) | 0.0 |
| Manchester United | ok | Google News | 8 | live | 12.2 |
| deepfake | ok | Google News | 8 | live | 5.9 |
| climate summit | ok | Google News | 8 | live | 7.3 |
| xqzvbn qrtplw zzkjhd | **empty** | Google News | 0 | live | 4.2 |

8 ok, 1 genuine empty, 0 failed. GDELT still rate-limits this IP (HTTP 429 after 11 to 15 s), so the three new queries and the nonsense query came from Google News after GDELT failed; the five older entries are real GDELT answers from 30 Oct. The cache folder is `server/cache/news/` and is gitignored (no cache is committed).
- Process note: the commit titled "index.js: no side effects on import ..." also contains the news module, tests and removals of `gdelt.js`, `gdelt.test.js` and `warm-gdelt.mjs`, because they were already staged when it ran. History was not rewritten.

## 4. UI states (done) — `client/src/Context.jsx`
Five states, each unmistakable and each with a Playwright test (mocked server responses; plus one unmocked test against the real API): **loading** (elapsed seconds and the provider being tried), **results** (provider in the header and on every article, article age), **empty** ("The news source answered and found no matching articles (Google News)", with a hint that long sentences rarely match), **failed** ("News sources did not answer (rate-limited, timed out). Tried: GDELT, Google News. Retry in N s." with a Retry button that counts down the server's queue spacing and is disabled until then; no raw bodies, codes or paths), and the **stale** banner ("Cached N days ago — live sources unavailable ... not a live search"). With no query the panel is absent. Footer carries the terms and GDELT attribution. Screenshots: `docs/screenshots/2026-11-01/01..05-*.png`.

## 5. Headline wording (done)
The headline now counts **domains, not engines**, and names engines that did not detect by family: clip 2 reads "Signals detected in two domains (face-visual, audio); Layer 1 and one DeepFakeBench model did not detect — see disagreement notice"; clip 3 reads "Signals detected in one domain (audio); Layer 1 did not detect"; four DeepFakeBench models all detecting still reads "one domain (face-visual)" (tested). The word "independent" is gone from the summary, UI copy, PDF intro, README, CLAUDE.md and the demo script (the only remaining use is negated, in the DeepFakeBench limitation: "agreeing is not independent confirmation"). Verdict logic is unchanged; only the headline text. The recorded sample will be re-recorded in verification so it carries the new line.

## 6. Import side effect (done)
`server/src/index.js` now exports `app` and `start()`; folder creation, `mongoose.connect`, job recovery and `listen` run only when the file is the entry point (`node src/index.js`, `node --watch`, `npm run dev`). multer's destination is a function so it no longer creates the uploads folder at import. `server/test/import-safety.test.js` imports the module in a child process with an unreachable database address and asserts it never calls `connect`, leaves mongoose disconnected, prints nothing about listening or recovery, and does not create `uploads/`. The live API restarted correctly through `node --watch` after the change.

## 7. Verification and report
- **Clean restart.** Everything stopped, then one `npm run demo` task, on **AC power** (the Mac was on battery for the whole 31 Oct session). I cannot open a Terminal window for you, so it ran from this session, not "a normal Terminal window". All six services and the API healthy; `npm run preflight`: READY, 0 failing, 0 warnings.
- **Speed is back.** Clips on the clean stack on AC power: clip 1 12.1 s, clip 2 19.1 s, clip 3 3.0 s, SyncNet and DeepFakeBench included, with no stalls and no crashes. These match the 30 Oct timings (11, 16, 2 s). So the multi-minute stalls and native crashes of 31 Oct were environmental (battery power and a long-running, throttled session), not the code; I never found a root cause beyond that correlation, so treat it as likely rather than proven. Rehearse on AC power.
- **Tests.** Server suite: **140 tests, 140 pass** (includes 21 news, 6 context-tier, 2 import-safety, the 8 error cases, the new headline cases). Playwright: **20 of 20 pass**, including the four real-provider news searches (run with `E2E_REAL_NEWS=1`). `vite build`: OK. Page height at 1080p: **3,670 px** (all engine verdicts and the headline above the fold); 4,458 px in the live-flow test at 1440x900.
- **Recorded sample** re-recorded from this clean clip 2 run (analysis `6ae720d397b164176306c897`) so it carries the new headline. Fresh screenshots in `docs/screenshots/2026-11-01/` (five news states, `final/`, real-provider news panels).
- **Three searches in the real UI** (real Chromium, real API, real providers; spec `client/e2e/real-news.spec.js`):
  1. Cached demo query "Nancy Reagan": 6 articles via GDELT (served from the cache), panel in the results state within 7 s of clicking Analyze.
  2. "deepfake": 8 articles via Google News. It had been warmed earlier this session, so this was a cache hit, not a live search. To exercise the live path I also searched the sentence that failed for the user, "FIFA president slaps Lamine Yamal", which was **not** cached: GDELT is still rate-limiting this IP, the search fell through to Google News, and 8 articles came back via Google News in 12 s (live).
  3. Nonsense "xqzvbn qrtplw zzkjhd": state "empty", "The news source answered and found no matching articles (Google News)", a genuine empty and clearly not an error.
- **Provider answers from this machine:** Google News RSS answers every time (HTTP 200 in about 1.2 s). GDELT answered HTTP 429 plain text after 11 to 15 s on every call today (3 reproduction calls, plus the warm-up and the live searches); the cooldown means searches now skip it for 60 s after a 429 and go straight to the fallback, so the user no longer waits 15 s per search.
- **Not fixed / caveats:** (1) GDELT itself is still throttled for this IP; I cannot fix that from here (a different network, or waiting, may help). (2) Google News RSS terms say personal, non-commercial feed-reader use; decision and risk are at the top, and it is one switch to turn off. (3) A long natural-language sentence may return nothing from GDELT even when it is not throttled (GDELT matches every word); Google handled the sentence fine, and the empty state tells the user to try keywords. (4) The Retry button's countdown uses the server's `retry_after_s`; I tested it with mocked responses, not against a live rate limit that clears. (5) The analysis now waits only 4 s for news; a slower search is delivered to the panel by polling and written back to the stored report, so a PDF or JSON downloaded in that window shows the search as PENDING.


# Session 2: AI summary of news headlines (opt-in)

## Decisions taken
- Endpoint takes `{query, articles}` from the client (clipped to title/source/date, max 10) rather than a job id, so it also works for a stored report whose job has expired. The server never sees anything else, and the contract is enforced in `cleanInput`.
- Citation numbers are 1-based positions in the list of titled articles; the UI numbers its cards the same way (`#news-article-N`).
- **Exports: left out.** The PDF and JSON do not include the summary or its audit. It is not reproducible, and leaving it out removes any risk of it reading as part of the forensic record. The audit block is visible in the UI only, marked NOT part of the reproducible forensic record.
- For a rejected response the raw text stays in the audit record (API response) but the UI withholds it ("not shown: the response failed validation"), so no unvalidated model text is displayed.
- Defaults: provider `stub`; Anthropic model `claude-haiku-5-5`; Ollama model `qwen2.5:3b-instruct`.
- Validation also applies the verdict-word rule to the gaps line, and rejects any sentence (split on . ! ?) without a trailing citation: strict by design, so an abbreviation such as "U.S." can cause a false rejection, which fails safe.

## Validation implemented
Strict JSON; exactly the keys relevance/matched/summary/gaps; relevance enum; matched unique and in range; summary at most 120 words and gaps at most 60; every sentence ends with citations; every citation exists; relevant/partial need matched, none_found requires []; verdict words only inside a cited headline.

## Tests
`server/test/news-summary.test.js` (15, mocked providers, no live LLM): valid, invalid JSON, bad index, uncited sentence, none_found rule, verdict word, injection headline, contract fields, failure/timeout+retry/unconfigured, flag-off 404 and silent limits, secret hygiene (fake key absent from logs, responses, audit, report JSON and a generated PDF). `client/e2e/news-summary.spec.js` (7): flag off, OK (chip, citations, footer, audit, request body), Ollama disclosure, loading, unconfigured, failed, rejected. Screenshots `docs/screenshots/2026-11-01/summary-*.png`.

## Live check
SKIPPED: `ANTHROPIC_API_KEY` is not set in the environment and Ollama is not running (no answer on localhost:11434). I did not install Ollama, pull a model or ask for a key. The Anthropic and Ollama request code is therefore tested against mocks only and has never made a real call.

## Verification (summary session)
Server suite 155/155 (15 new). Playwright 23 passed, 4 skipped (the real-provider spec, which needs `E2E_REAL_NEWS=1`, and an a11y variant). Preflight READY, 0 failing. `vite build` OK. Page height at 1080p with the flag off: 3,670 px (unchanged baseline); in the mocked summary spec (clip 3, 3 headlines) 3,973 px with the flag off and 4,546 px with the flag on and the summary open (the button alone adds one line).

# Session 3: visible AI summary (Part A) and full-scene engines (Part B)

## Decisions taken
- `npm run demo:ai*` go through `scripts/demo-ai.mjs`, which sets the flag and provider and nothing else. It refuses to start when an API is already running on the port with a different summariser setting (that API would ignore the flag), and for `anthropic` it exits at once if `ANTHROPIC_API_KEY` is not in the shell. `demo:ai:local` starts `ollama serve` itself if needed.
- Ollama default model is `qwen2.5:7b-instruct`; `qwen2.5:3b-instruct` stays the documented fallback.
- The 7b model first failed validation on "Nancy Reagan" (5 of 5): it wrote a range citation `[2-6]` and an uncited sentence. Validation was NOT loosened. Only the system prompt was changed, in two steps: (1) explicit citation format (each number in its own brackets, no ranges, every sentence cited); this fixed Nancy (5/5 accepted) but broke "FIFA..." (0/5: the model dropped the `gaps` key); (2) "all four keys are required, gaps is never left out"; both queries 5/5 accepted. At temperature 0 the output is deterministic, so 5 runs of a query are identical; the rate says "this prompt and model pass or fail for this input", not a probability.
- AIGVDet: the code default threshold 0.5 was used, not the paper's 0.1 (recorded on the card). DeMamba: sigmoid 0.5.
- DeMamba stays enabled by default: the "disable if degenerate" rule is for engines that say almost everything DETECTED or NOT_DETECTED, and in the sanity run it did neither (13/50 real and 29/50 fake DETECTED). But it flags 26% of real clips and the real demo clip 1 (0.9987), which changes clip 1's headline. Switch it off by removing `DEMAMBA_API_URL` from `server/.env`; the demo script says so.
- The CoCoVideo sanity run could not be done (the videos are not on this machine); GenVidBench was used instead, with the caveats in `docs/fullscene-sanity-2026-11-01.md`.
- The informational transcription row (Whisper, verdict N/A) may now sit just below the 1080p fold; every detection verdict is still above it, and the fold test was changed to say so.
- Disagreement notices list training-data families, not engines (`detected_families` etc.), the headline joins more than two groups as "A, B and C".

## Part A
- Local model installed: `brew install ollama` (0.40.13), `ollama pull qwen2.5:7b-instruct`, 4.7 GB on disk (`~/.ollama` 4.4 GB). Free disk was 795 GiB before and 791 GiB after the model; the full-scene weights add about 1.1 GB.
- Live check (real UI, real news providers, real local model, flag on):
  - "Nancy Reagan" (6 GDELT articles): chip "Partly relevant"; summary "One headline mentions Nancy Reagan working with Todd Bridges in the TV show Diffrent Strokes [1]. The other headlines do not focus on her [2][3][4][5][6]."; matched [1]; validation passed; 5/5 accepted with the final prompt.
  - "FIFA president slaps Lamine Yamal" (8 Google News articles): chip "No relevant headlines in these results"; summary "None of the headlines mention a FIFA president slapping Lamine Yamal [1][2][3][4][5][6][7][8]."; gaps "All headlines are unrelated to the search text."; 5/5 accepted. Observation, not changed: several of those headlines are about FIFA, Yamal and a slap-related altercation at the World Cup final, so "unrelated" is a strong reading; the chip is the model's judgement and the validator only checks form.
  - Audit records are in the UI audit panel (provider, model, timestamp, both prompts, raw response, validation); no key exists in the local-model path. Screenshots: `docs/screenshots/2026-11-01/real-ai-*.png`.
- Anthropic live check skipped: `ANTHROPIC_API_KEY` is not set.

## Part B
See `docs/fullscene-engine-survey.md` (go/no-go and evidence) and `docs/fullscene-sanity-2026-11-01.md`. Built: AIGVDet and DeMamba (third-party). Not built: D3 (no decision threshold), ReStraV (no weights released), UNITE (no release found).
- Weights (SHA-256 in `fullscene-service/weights.sha256`): AIGVDet original.pth c2df6f47...d59bdd (Hugging Face mirror only), optical.pth 23a167ba...893b19 and raft-things.pth fcfa4125...a7e1 (each byte-identical between Google Drive and the mirror), DeMamba best_acc.pth f89897c7...56ce17 (third-party). None committed.
- Verification: 162 server tests pass (7 new in `fullscene.test.js`, 15 in `news-summary.test.js`); Playwright 25 pass, 6 skipped (the real-provider and real-AI specs need an env flag).
- Page height at 1080p (recorded sample of clip 2, collapsed rows): 3,670 px before the new engines, 4,129 px after (two rows, the full-scene group header and its shared limitations note). With the AI summary closed the news panel adds the button line only.
- Clean restart: everything stopped, then `npm run demo:ai:local`. The Mac was **on battery** (84%) for this restart; AC power could not be arranged from here. Clip times on this stack: 11.1 s, 23.1 s, 4.0 s.
