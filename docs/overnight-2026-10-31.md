# Session log, 31 Oct 2026 (branch layer2-overnight-2026-10-30, started at a2135d2)

## Why the previous session ended (one line)
`docs/overnight-2026-10-31.md` did not exist before this session and the repo has no "Phases 4-9" brief: the previous brief had five items and all five were completed and pushed (`a2135d2`); the test count moved only 103 -> 105 because items 2 to 4 changed the client and were covered by Playwright (7 -> 12 tests), not by server tests; the session ended because the brief was finished, not from the context limit or from the failed pushes (those cost time, not work).

## Decisions taken

## 1. Inline caveat marker (done)
- Rule, applied to every engine, not special-cased: a NOT DETECTED from any engine that is not CALIBRATED (today: all of them) shows an amber marker on its COLLAPSED row. Model engines: "weak evidence, see limitations"; non-model engines (container metadata, C2PA): "not a clearance, see limitations" (their NOT_DETECTED means a check passed, not that a score was low). Rows that are not NOT DETECTED keep "limitations inside". Tested on the 1080p fold test for every NOT DETECTED row.
- Height cost: 3,655 px -> **3,688 px** at 1080p (+33 px: one row's label wraps to a second line); the summary and all verdicts are still above the fold.

## 2. GDELT cache TTL and warm-up
- TTL is configurable (`GDELT_CACHE_TTL_HOURS`), **default 7 days (168 h)**; invalid or missing values fall back to the default. `server/.env` did not override it. Tested (3-day-old entry is served from cache by default and is stale under a 24 h TTL).
- Warm-up outcome: see the entry at the end of this file (the run was still in progress when this item was committed).

## 3. Error-path hardening (done)
- Probed all eight cases against the live API first: the server never crashed on any of them; the work was wording and one early rejection.
- Changes: zero-byte uploads are refused at upload (HTTP 400, "The file is empty (0 bytes)..."); unreadable files get plain wording from `describeUnreadable` (empty / cut short with a missing index, only when the file starts with a real container signature / does not look like a video / generic), never ffprobe text, paths or command lines; audio-only files say "no video track (audio only)". The old text "(FFprobe: ...)" is gone.
- Behaviour by case (tests in `server/test/error-cases.test.js`, live ones skip when the API is down): 1 zero-byte -> 400 plain message. 2 non-video renamed .mp4 -> job FAILED "does not look like a video". 3 truncated -> FAILED "cut short"/"does not look like a video"; a truncated MKV whose header still reads completes with INCONCLUSIVE engines. 4 no audio -> completes, audio not applicable. 5 audio-only -> FAILED "audio only". 6 over the limit -> 413 naming the limit, no partial file. 7 one frame -> completes, engines that cannot judge are INCONCLUSIVE with a reason. 8 very wide (1200x100) and very tall (90x640) -> complete. No user-visible message in any case contains a path, command line or tool name (asserted).
- `npm test` now runs test files serially (`--test-concurrency=1`): the upload-limit test counts files in the shared uploads folder and raced with the new live tests. 115 tests pass.

## 5. UI port audit (done)
- The "old client" is `client/src/` at commit `63050fb` (no `client/src/old/` exists in history). Full table in `docs/ui-port-audit.md`.
- Found 17 behaviours with no counterpart. Restored 10: coverage note, evidence expander and version/calibration line per engine, transcript language/probability/segments, claim-adjudication placeholder line, media diagnostics, recorded-sample banner with date and clip, live engine status (compact expander on the upload screen), prototype disclaimer, audio-window hint.
- Left out on purpose (logged with reasons in the audit): signal meter and raw-score bar (both invite reading counts or raw scores as a verdict or probability), technique sub-headings, per-card chips, stale "Planned" chips, manual refresh, hero stats strip.
