> DeMamba was later removed from the project by the owner on 6 Nov 2026.

# 2 Nov 2026 session

## 1. DeMamba off by default (done)
- **Decision taken (by the project driver, after seeing the sanity run; not pre-registered):** DeMamba is disabled unless `DEMAMBA_ENABLED=1`. Reasons: 13 of 50 real clips flagged (26%), 0.9987 on the real-face demo clip, unverified third-party checkpoint. `DEMAMBA_API_URL` no longer switches it on or off.
- Registry flag `disabled_by_default` / `enable_env`; `engineEnabled()` gates the analysis task list and the pipeline stages; the engine-status panel and API list it as "Disabled by default" with the reason; the "N of M engines live" count excludes it; preflight prints "disabled (expected)". The enabled card leads with: third-party fine-tune, provenance unverified, 26% of real clips flagged, DETECTED is weak evidence.
- Clips re-run with it off (`docs/engines-demo-clips-final-2026-11-02.json`): clip 1 "No signals detected by the engines that ran (uncalibrated)", clip 2 "Signals detected in two domains (face-visual, audio); Layer 1 and one DeepFakeBench model did not detect — see disagreement notice", clip 3 "Signals detected in one domain (audio); Layer 1 and AIGVDet did not detect". Recorded sample re-recorded.
- Docs updated: survey, sanity doc (the original "keep enabled" recommendation is kept and marked as overridden), demo script (default path without DeMamba, Q&A "Why is DeMamba built but off?"), CLAUDE.md, README, .env.example.

## 2. Summary relevance levels (done, FIFA case NOT fixed)
- New definitions and chip texts as briefed; schema and validation untouched (all 16 summary tests pass, one new test pins the definitions).
- `scripts/summary-regression.mjs` added (by hand, local Ollama). After the definitions and two prompt revisions the 7b model still answers none_found for FIFA/Yamal (and for the synthetic same-people-different-event case); revision 1 made another fixture worse; I reverted to the plain definitions. Reported honestly in `docs/summary-regression-2026-11-02.md`, with the live results: Nancy Reagan "Related headlines only", FIFA "No related headlines" (still an overclaim).
- **Decision taken:** not loosening validation, and not adding an entity-overlap rule, because the brief forbids changing validator strictness.

## 3. Sample video links (done, investigation only)
`docs/sample-videos-status.md`. The sample folder (`layer2-demo/sample_videos`) has no dangling links; the dangling ones are in `dfd-data/scratch/p38_infer_test` (cocovideo 200/200, df26 200/200, ffpp_df40 100/200). Cause: `dfd-data/logs/m47_cleanup.log`, 27 Oct 16:27, deleted the extracted datasets; the CoCoVideo zip had been 0 bytes since 22 Oct (Drive quota). Four real CoCoVideo clips survive byte-identical in `layer2-demo/sample_videos/cocovideo_100/_unused_from_aborted_runs`; no fake CoCoVideo clip exists anywhere. Nothing downloaded or restored.

## 4. Fresh-clone setup for AIGVDet (done)
`fullscene-service/setup.sh` now downloads all weights from the Hugging Face mirror it already used (no Google Drive), then runs `verify-weights.sh`, which checks each file against `weights.sha256` and stops with a plain message on a mismatch or missing file (tested with a tampered `original.pth`: MISMATCH line, failure notice, non-zero exit). **Provenance note:** `optical.pth` and `raft-things.pth` were cross-checked against the official Google Drive release (identical SHA-256); `original.pth` could only be cross-checked against the Hugging Face mirror, not against the official Drive release. No weights committed.

## 5. Verification
- Clean restart on **AC power**: everything stopped, one `npm run demo:ai:local`. Preflight READY, 0 failing; AIGVDet OK, DeMamba "disabled (expected)"; "AI summary: ON, provider ollama, model qwen2.5:7b-instruct, reachable yes".
- Server tests 165 of 165. Playwright 25 passed, 6 skipped (real-provider and real-AI specs, need an env flag; the DeMamba-enabled card check needs `E2E_DEMAMBA=1` on a stack with `DEMAMBA_ENABLED=1`, not run). `vite build` OK.
- Clips with the default engines (`docs/engines-demo-clips-final-2026-11-02.json`): clip 1 "No signals detected by the engines that ran (uncalibrated)" (14.1 s); clip 2 "Signals detected in two domains (face-visual, audio); Layer 1 and one DeepFakeBench model did not detect — see disagreement notice" (22.1 s); clip 3 "Signals detected in one domain (audio); Layer 1 and AIGVDet did not detect" (4.0 s).
- Page height at 1080p (recorded sample of clip 2, collapsed rows): 3,670 px before the full-scene engines, 3,891 px now (AIGVDet row, group header, shared limitations note; DeMamba off).
- Not done / open: the 7b model still answers none_found for the FIFA search (chip "No related headlines" overclaims); DeMamba-enabled path not exercised end to end in Playwright.
