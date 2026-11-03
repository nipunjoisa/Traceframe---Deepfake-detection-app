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
