# Overnight session 2026-10-30 (unattended)

Branch: `layer2-overnight-2026-10-30`. Started 2026-10-29 22:05 IST.

## Decisions taken
- Layer 1 service port: the brief says 9100, but AASIST already owns 9100 (`npm run aasist`). Layer 1 uses **9300** instead.

- Brain background words: the design's particle field used the words REAL / FAKE / SYNTHETIC / AUTHENTIC as decoration. Replaced with FRAMES / AUDIO / MOTION / METADATA (rule: no REAL/FAKE verdict-like text anywhere).
- "Raw model score" label: for DeepFakeBench/AASIST the stored raw value is the engine's certainty in its own outcome (max(p, 1-p)), so "0.96" beside NOT DETECTED read like a high fake score. UI and PDF now say "Raw engine output ... the engine's own certainty in the outcome shown, uncalibrated; not a probability that the clip is fake". `normalize.js` was not changed (field name `raw_score` stays; flagged for Nipun).

- Layer 1 service is standard-library `http.server`, not FastAPI: the dfd-v2 venv has no FastAPI/uvicorn and installing into it would modify a frozen environment (rule 3). It lives in `services/layer1/` as asked.
- Layer 1 request format: the brief says `POST /analyse {video_path}`. The service accepts BOTH that JSON and the raw video body (octet-stream) so the Node adapter streams the upload exactly as it does for AASIST/DeepfakeBench.
- Layer 1 output field: the repo's schema uses `confidence`, not `decision_confidence` (docs/LAYER1_USAGE.md, predict.py). The adapter reads the real field names and validates `layer1.infer/2` strictly (schema, checkpoint hash, calibrated, numeric ranges).
- Generic low-confidence gate bypassed for Layer 1: the adapter sends an explicit `outcome` (fake -> DETECTED, real -> NOT_DETECTED) and does not pass `confidence` as `decision_confidence`. Otherwise a "real" call just under the 1.963 logit threshold (confidence 0.19) would be turned INCONCLUSIVE by the `ENGINE_MIN_CONFIDENCE=0.6` rule, which contradicts the specified mapping.
- Layer 1 stays UNCALIBRATED on the platform: `CALIBRATION_REGISTRY` is empty and the platform rule is that only registered mappings may be CALIBRATED. Layer 1's own temperature-scaled p(fake) is shown as a labelled raw score, `confidence` stays null.
- Layer 1 limitation figures taken from the repo, not the brief, where they differ: Wan 2.6 is flagged ~12% at the operating threshold for the frozen 12k checkpoint (m40: 0.117; the brief's 14% is the 6k candidate's 0.137); real-video false-positive range is 0.01 to 0.28 (m40 12k), not 0.04 to 0.28. The ~0.39 logit encoder-build shift in the brief IS in the repo (reports/m44-encoder-build-effect.md: mean offset 0.39, max 1.75, 4 of 47 reals flip at the threshold); docs/LAYER1_USAGE.md still quotes the older <=0.027, which m44 supersedes.
- dfd-v2 HEAD is `f5779c0`, 13 commits after tag `layer1-v1.1`; `git diff layer1-v1.1 HEAD -- src pyproject.toml` is empty, so inference code is identical. Not checked out (read-only).
- Engine domain/technique for Layer 1 stays Face/Spatial (design doc 6.4, existing tests) although Layer 1 is a scene+face detector. Flagged below as a design observation.
- Playwright selector: nested limitation `<li>`s matched `ol.engines li`; test now uses `ol.engines > li`.
- Open-set card: there is no FAMILIAR/UNFAMILIAR state any more and `OOD_THRESHOLD` is ignored (the card says so if it is set). Status is `RAW SCORE ONLY, NOT INTERPRETED` with the raw score, or `NOT AVAILABLE` when Layer 1 returned none. The summary-line logic for a future *calibrated* UNFAMILIAR is kept but inert, so a validated method can be slotted in later. Rationale: m40 measured that the score separates datasets, not generators.
- The open-set card is rendered outside the engine list in the UI so it cannot be mistaken for a verdict row.

## Phase 0 — safety and baseline (22:05)
- Repo: `/Users/nipunjoisa/LAYER 2 DFD/traceframe-mern` (server/ and client/ present).
- Committed all previous-session work as `84e398f` "Baseline: port Flask UI design to React client" on `main`, then branched.
- Node v26.12.1, npm 11.20.0, MongoDB up (pid 715).
- Preflight: READY, 0 failing. Live: DeepFakeBench, AASIST, Whisper. Offline (expected): Layer 1, SyncNet, C2PA. Ports 5173/8000/9000/9100/9200 listening.

## Phase 1 — verify the new UI (22:05-22:09, machine clock)
- Stack was already up from earlier (`npm run demo`), preflight READY.
- Installed `@playwright/test` in the client workspace + chromium. Config `client/playwright.config.js` uses swiftshader flags so WebGL works headless.
- `client/e2e/smoke.spec.js`: upload slide -> pick 1_real_face.mp4 -> loading -> results (real API) -> verdict-label assertions -> no fused-score/REAL-FAKE text -> theme toggle -> PDF download -> no console errors. PASSES (~20 s). Screenshots in `docs/screenshots/2026-10-30/`.
- Verdicts: upload OK, loading OK (real stage chips, brain + scanline), results OK (dark and light), PDF export OK (download fired, no error).
- Defects found and fixed: the two decisions above.

## Phase 2 — Layer 1 as a real engine (22:09-22:34, machine clock)
Verified before building: checkpoint SHA-256 = 5b561418...d50c8 (matches); sidecar present and bound to it; inference runs on MPS; one-shot CLI ~7 s, warm ~1 s; `git status` of dfd-v2 unchanged (only a pre-existing untracked .DS_Store).
Built: `services/layer1/service.py` (+README), `server/src/layer1.js` (adapter, mapping, encoder guard, limitations, service -> subprocess fallback), registry/normalizer/analyzer wiring, `npm run layer1`, demo.mjs and preflight.mjs integration (preflight verifies the checkpoint SHA-256 and the live service), `.env.example`, `scripts/analyse-clips.mjs`.
Port: **9300** (9100 is AASIST). Service refuses to start on a checkpoint hash mismatch.
Tests: `server/test/layer1-engine.test.js` (9 tests: live /health, happy path through a real HTTP mock, near-threshold real call stays NOT_DETECTED, service-down fallback and both-down, 8 schema rejects without retry, timeout without fallback, encoder-guard match/mismatch, limitations content, failed run = INCONCLUSIVE). Four older tests that encoded "Layer 1 is under development" were updated. Suite: 67 pass, 0 fail.
UI: Layer 1 card shows warnings and an always-visible "Limitations of this engine" list; the raw-score line uses the engine-specific label; the PDF carries the same text.

### Layer 1 measured output on the three demo clips (real API, analyses in Mongo)
| clip | logit | p_fake (T-scaled) | decision -> platform | ood_score (raw) | total s |
|---|---|---|---|---|---|
| 1_real_face.mp4 | -2.29 | 0.156 | real -> NOT_DETECTED | 1344.0 | 1.05 |
| 2_deepfake_face.webm (RepresentUs "Putin" ad, disclosed as not real) | -2.62 | 0.127 | real -> NOT_DETECTED | 1398.6 | 1.48 |
| 3_tts_no_face.mp4 | -1.84 | 0.205 | real -> NOT_DETECTED | see JSON | n/a |
Operating threshold logit 1.963, temperature 1.354, device mps, encoder matches reference (ffmpeg 9.0.2 / libx264 core 165 r3222 b35605a), no warnings. Full findings: `docs/layer1-demo-clips-2026-10-30.json`.
Reading: Layer 1 does NOT flag the disclosed deepfake (clip 2) while DeepFakeBench and AASIST do. That is consistent with its documented limits (single seed, near-chance on out-of-benchmark generators) and is exactly why a Layer 1 NOT_DETECTED is presented as weak evidence. All three ood_scores sit above the in-sample p95 (883.9), including the real clip, which is further evidence the score tracks dataset identity (Phase 3).

## Phase 3 — open-set card, honestly (22:34-22:37, machine clock)
`YET TO BE FINISHED` is gone from the server, the UI and the PDF. The card states that Layer 1 is wired in, shows the raw ood_score and the in-sample p95 reference, and says plainly that the score was validated and found to track dataset identity, not generator novelty (AUROC 0.64 closed-source fakes / 0.63 open-weight fakes / 0.63 reals; held-out generator 0.25), so it is reported for transparency and must not be read as evidence of an unseen generator. It never reaches an outcome, a count or the summary line (tested with ood 10 vs 99999). Tests 67/67; smoke test asserts the card text and screenshots it (`04c-open-set-card.png`). `client/test-results/` removed from git and ignored. README/CLAUDE.md still describe the old state: Phase 5.
Known follow-up: the saved recorded sample still carries the old `open_set`; Phase 6 refreshes it with `npm run record-sample`.

## Phase 4 — restore dropped UI pieces (22:37-22:39, machine clock)
- (a) engine run-status panel, (b) JSON + server-PDF download links, (c) audit panel restored in the new design (`client/src/Panels.jsx`). They were built and committed together in one commit rather than three (they share the same file and data change), a small deviation from "commit separately".
- (a) needed server data that did not exist: wall-clock per-engine duration (`runEngines`) and the engine's real execution status (COMPLETED / UNAVAILABLE / FAILED) are now on every finding as `execution`. Tests: `server/test/run-status.test.js`.
- (c) shows the ingestion SHA-256 (the smoke test asserts it equals the SHA-256 of the file it uploaded), ffprobe facts, per-engine versions, checkpoint SHA-256, and for Layer 1 the encoder build used vs the reference, device, torch / open_clip, and the calibration sidecar SHA-256.
- Smoke test extended (run status, audit, JSON and PDF downloads); screenshots `04d-run-status.png`, `04e-audit.png`.
- Old recorded sample predates `execution`, so the panel labels it "status not recorded" until Phase 6 refreshes it.
- (d) frame strip and (e) waveform restored (`client/src/Media.jsx`), committed together. Smoke test asserts every thumbnail loads and the waveform renders; screenshots `04f-frames.png`, `04g-waveform.png`. Per-frame values are labelled raw and uncalibrated, never combined.

## Phase 5 — docs (22:39-22:41, machine clock)
- CLAUDE.md: client section rewritten for the React UI (files, no router, design CSS, brain, e2e + the `ol.engines > li` selector); new Layer 1 section (frozen tag, checkpoint hash, service and port, verdict mapping, limitations that must always be surfaced, encoder-build guard, unseen-content score); known-gaps updated; every existing reporting rule left intact.
- README: Layer 1 section, port 9300, env table, engine table, front-end section, scripts, limitations.
- The server-rendered PDF (`server/src/report.js`) now also carries each finding's warnings, limitations and raw-score label; a test records the text written to the PDF and asserts it. `docs/demo-script.md` got a staleness banner and an updated open-set bullet but was not rewritten (panel names in it are from the old UI).

## Phase 6 — full verification (22:41-22:48, machine clock)
- 6.1 Clean stop of all six ports, `npm run demo` (starts API+client, Whisper, AASIST, DeepFakeBench, Layer 1), `npm run preflight`: **READY, 0 failing, 0 warnings**. Offline-as-expected: SyncNet, C2PA placeholder, Fact Check key.
- 6.2 `npm test`: **70 pass, 0 fail, 0 skipped** (includes the live Layer 1 `/health` check, the PDF-text assertions and the engine-timing tests).
- 6.3 `npm run demo:clips` (idempotent, clips already present) then all three clips through the real API: results in `docs/layer1-demo-clips-final-2026-10-30.json`. Layer 1 logits are identical to the earlier run (-2.29 / -2.62 / -1.84): deterministic on this build.
- Extra, live: with the Layer 1 service killed, a real analysis still completed with `called_via: subprocess` (6.6 s, same logit 0.156, encoder matches reference); service restarted afterwards.
- 6.4 `npm run record-sample` from the fresh run of `2_deepfake_face.webm`: the recorded sample now includes Layer 1 (with limitations), the new open-set card and `execution` data.
- 6.5 Playwright: 2 tests pass (live flow; recorded sample, which must stay labelled). Fresh screenshots in `docs/screenshots/2026-10-30/final/`.
- 6.6 `vite build` succeeds. (Bundle is ~1.1 MB because of three.js + jsPDF; not split.)
