# Session log, 31 Oct 2026 (branch layer2-overnight-2026-10-30, started at a2135d2)

## Why the previous session ended (one line)
`docs/overnight-2026-10-31.md` did not exist before this session and the repo has no "Phases 4-9" brief: the previous brief had five items and all five were completed and pushed (`a2135d2`); the test count moved only 103 -> 105 because items 2 to 4 changed the client and were covered by Playwright (7 -> 12 tests), not by server tests; the session ended because the brief was finished, not from the context limit or from the failed pushes (those cost time, not work).

## Decisions taken

## 1. Inline caveat marker (done)
- Rule, applied to every engine, not special-cased: a NOT DETECTED from any engine that is not CALIBRATED (today: all of them) shows an amber marker on its COLLAPSED row. Model engines: "weak evidence, see limitations"; non-model engines (container metadata, C2PA): "not a clearance, see limitations" (their NOT_DETECTED means a check passed, not that a score was low). Rows that are not NOT DETECTED keep "limitations inside". Tested on the 1080p fold test for every NOT DETECTED row.
- Height cost: 3,655 px -> **3,688 px** at 1080p (+33 px: one row's label wraps to a second line); the summary and all verdicts are still above the fold.
