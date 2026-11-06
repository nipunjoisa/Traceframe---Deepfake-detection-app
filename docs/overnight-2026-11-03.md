> DeMamba was later removed from the project by the owner on 6 Nov 2026.

# Overnight log, 3 Nov 2026 (branch layer2-overnight-2026-10-30, start head 23ff778)

## Decisions taken
- Item 1: the absence guard lives in `server/src/news-summary.js` (`absenceGuard`, `applyGuard`) and runs after `validateSummary`. Validation and the prompt are untouched.
  Why a guard that only weakens: wrongly asserting that no related headlines exist is the harmful error; wrongly hedging is not. The guard maps none_found to cannot_tell and nothing else; it never produces partially_relevant or relevant_found and ignores every other model value.
- The override is carried in `result.guard` (note text, terms) and `audit.guard` (original model value, terms). The raw model response stays untouched in the audit. Terms are listed in the order of the search text.
- Plurals: a trailing "s" is stripped on tokens longer than 4 characters (not "ss"). Accents are folded.

## Item 1: deterministic guard on "No related headlines"
- Tests: 7 new in `server/test/news-summary.test.js` (FIFA/Yamal triggers, Taylor Swift/Prince William triggers, no-overlap does not, stopword/generic/short/lone-term does not, never upgrades, summarise() applies it after validation and records it in the audit only, injection fixture has no engine effect). 23/23 pass.
- Playwright: `guard override` in `client/e2e/news-summary.spec.js`; screenshot `docs/screenshots/2026-11-03/summary-guard-override.png`.
- Regression (7b, guard applied) is in `docs/summary-regression-2026-11-03.md`.

## Item 4: demo-day checklist
- `docs/demo-day-checklist.md`, one page; clip tables copied from `docs/engines-demo-clips-final-2026-11-02.json`.
- Decision: the 60 s stall limit is my choice (clip 2, the slowest, takes about 22 s); adjust if you prefer.

## Item 2: larger local model trial
- Disk 788 GB free (needed 20); `ollama pull qwen2.5:14b-instruct` (9.0 GB) done.
- 14b regression: 6/18 validated, 12 rejected for an uncited sentence. FIFA not held, no-overlap regressed, so the default stays 7b (rule from the brief). Tables, seconds and memory pressure in `docs/summary-regression-2026-11-03.md`.
- The 14b model stays pulled (9 GB) for later trials.

## Item 3: DeMamba-enabled check
- Default stack: engine-status panel line shows "Disabled by default" with `DEMAMBA_ENABLED` named (`docs/screenshots/2026-11-03/demamba-status-disabled.png`, `client/e2e/demamba-state.spec.js`).
- Stack restarted with `DEMAMBA_ENABLED=1 npm run demo`: fullscene `/health` listed both detectors; `E2E_DEMAMBA=1` run of `fullscene.spec.js` and the status spec passed. The DeMamba card carries the family line "THIRD-PARTY", "provenance unverified" and "26%", and its first limitation is "THIRD-PARTY fine-tune, provenance unverified ... flagged 13 of 50 real clips (26%) ... A DETECTED from it is weak evidence." Screenshots: `fullscene-cards.png`, `demamba-status-enabled.png`. Page height with DeMamba on, rows expanded, 1080p: 4,957 px.
- That stack was then stopped; the default (DeMamba off) is restored for item 5. `preflight` run from a shell without the variable reports DeMamba as disabled, as expected, because it reads its own environment.

## Item 5: verification
- Clean restart with `npm run demo:ai:local` (DeMamba off). Battery power, not AC: the Mac was unplugged during this session, so timings are slightly different from the 2 Nov run (12.1 / 19.1 / 3.0 s against 14.1 / 22.1 / 4.0 s, i.e. no slower).
- Preflight READY, 0 failing; "AI summary: ON, provider ollama, model qwen2.5:7b-instruct, reachable yes"; DeMamba "disabled (expected)".
- `npm test`: 172/172. Playwright: 27 passed, 6 skipped (flag-gated live news/AI and E2E_DEMAMBA specs; the DeMamba one was run separately in item 3). `vite build` OK.
- Three clips end to end: headlines and every engine verdict identical to 2 Nov (`docs/engines-demo-clips-final-2026-11-03.json`), so the checklist tables stand.
- Page height, 1080p recorded sample: 3,891 px (unchanged); full-scene run with rows expanded 4,196 px.

## Follow-up request: remove two engines, news context window
- Removed the C2PA and container-metadata engines (source, tests, fixtures, registry, analyzer, health's built-in branch, `summary_excluded`/`never_detected`/`declaration_only`). This is the project driver's instruction; `docs/LAYER2_Platform_Design_Document_FINAL.docx` still describes both engines. `normalize.js` drops them from older stored jobs (`REMOVED_ENGINES`).
- Clips re-run (`docs/engines-demo-clips-no-c2pa-metadata-2026-11-03.json`): headlines, counts and all remaining verdicts identical. Recorded sample re-recorded from clip 2 (analysis 6ae9b100d46353a626c27827).
- News context is now a button on the results page that opens a modal window (native `<dialog>`: Esc, X and backdrop close it, focus returns to the button, state survives closing). A divider separates the articles from a "Summarise with AI" button. Decision: "after articles found" read as after the article list; the window's title bar has its own rule above the list.
- Tests: server 155/155; Playwright 27 passed, 6 skipped and 1 failed on a leftover assertion, which was fixed and that spec re-run alone (passed), so 28 of 28 non-skipped pass across the two runs. `vite build` OK. Page height at 1080p (recorded sample): 3,485 px, down from 3,891 px.

## Corrections to the 3 Nov report above
- The guard's shared terms on the real FIFA headlines are `fifa, slaps, lamine, yamal`. The report and the regression doc said `fifa, president, lamine, yamal`, which came from the unit-test fixture. Doc corrected.
- The regression doc said 7b ran without swapping. Memory was not measured for 7b, so that claim was removed.
