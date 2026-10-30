# Overnight handover — TraceFrame Layer 2, 2026-10-30

Branch: `layer2-overnight-2026-10-30` (not merged, no PR). Session ran unattended from 22:05 to about 22:50 on the machine clock (the clock, not my estimate; the brief's 06:00 deadline was never close). Every step below was verified by running it; where something could not be verified, it says so.

## What works now that did not at 22:00
- **The ported UI was never looked at before; now it is tested.** A Playwright suite (`cd client && npx playwright test`, 3 tests) drives the real UI against the real API: upload, loading, results, theme toggle, PDF download, no console errors, every engine row shows an allowed verdict, no fused score and no REAL/FAKE text anywhere, the ingestion SHA-256 shown equals the SHA-256 of the file uploaded, frame thumbnails load, the recorded sample is labelled, a corrupt upload ends on the upload slide with a readable reason. Screenshots: `docs/screenshots/2026-10-30/` (and `final/`).
- **Layer 1 v1 (frozen, tag `layer1-v1.1`) is a real engine.** Checkpoint hash verified (5b561418…d50c8) at service start, in preflight, and on every result. `npm run layer1` (port 9300) keeps it warm; if the service is down the API runs `python -m dfd.infer` once (tested live: same score, 6.6 s). Failures, timeouts and schema rejects are INCONCLUSIVE with a reason. `npm run demo` and `npm run preflight` include it.
- **Layer 1's limitations travel with every result** (structured `limitations`, always visible on its card, in the client PDF and in the server PDF), including the closed-source result (AUC 0.483), the 0.01 to 0.28 false-positive spread, single seed, and "NOT_DETECTED is weak evidence".
- **Encoder-build guard**: compares the ffmpeg / libx264 Layer 1 actually used with the reference (9.0.2 / core 165) and attaches the ~0.39 logit warning on a mismatch; warns, never blocks. The audit panel shows used vs reference.
- **The open-set card is honest**: `YET TO BE FINISHED` is gone; the raw unseen-content score is shown as `RAW SCORE ONLY, NOT INTERPRETED` with the statement that it tracks dataset identity, not generator novelty.
- **Restored UI pieces** (new design): engine run-status panel (ran / unavailable / failed / skipped, wall-clock time per engine), JSON and server-PDF download links, audit panel (hash, ffprobe facts, versions, checkpoint and sidecar hashes, encoder build, latency), frame strip, waveform, and the engine-disagreement notice.
- **Server data that did not exist**: per-engine `execution` (status, duration) on every finding.
- **Docs**: CLAUDE.md (client section rewritten, new Layer 1 section, every reporting rule kept), README, `services/layer1/README.md`.
- **Verification** (all after the last code change): 75 server tests pass (0 fail, 0 skipped), 3 Playwright tests pass, `vite build` succeeds, `npm run preflight` READY with 0 failing and 0 warnings, all three demo clips analysed end to end, recorded sample refreshed with Layer 1.

## Layer 1's measured output on the three demo clips (real API, device mps, encoder matches reference)
| clip | Layer 1 | logit | p_fake (T-scaled) | ood_score (raw) | what the other engines said |
|---|---|---|---|---|---|
| 1_real_face.mp4 (White House address) | NOT_DETECTED | -2.29 | 0.156 | 1344.0 | DeepFakeBench NOT_DETECTED, AASIST NOT_DETECTED |
| 2_deepfake_face.webm (RepresentUs "Putin" ad, disclosed as not real) | **NOT_DETECTED** | -2.62 | 0.127 | 1398.6 | DeepFakeBench DETECTED, AASIST DETECTED |
| 3_tts_no_face.mp4 (macOS TTS over a plain background) | NOT_DETECTED | -1.84 | 0.205 | 2028.2 | DeepFakeBench INCONCLUSIVE (no face), AASIST DETECTED |

Operating threshold logit 1.963, temperature 1.354. Identical logits on two separate runs (deterministic on this build). Full findings: `docs/layer1-demo-clips-2026-10-30.json` and `docs/layer1-demo-clips-final-2026-10-30.json`. **Layer 1 did not flag the known deepfake.** That is consistent with its documented weakness, and it is the reason its NOT_DETECTED is displayed as weak evidence. All three ood_scores exceed the in-sample p95 reference (883.9), including the real clip, which fits the finding that the score tracks dataset identity.

## Decisions I took on my own, and why
All are also listed under "Decisions taken" in the session log below. The ones most worth your review:
1. **Port 9300, not 9100**: AASIST already owns 9100.
2. **Standard-library HTTP service, not FastAPI**: the dfd-v2 venv has no FastAPI and installing would modify a frozen environment.
3. **~~Layer 1 bypasses the generic confidence gate~~ — WITHDRAWN (follow-up, 2026-10-30).** The "deliberate exception" was wrong: it papered over a gate that read the wrong quantity. Layer 1's own `confidence` (0.19 for a real call near the threshold) is relative to its operating point, not confidence in the stated decision. The gate now reads confidence in the stated decision, `max(p, 1-p)` (a p(fake)=0.19 real call is 0.81 and passes), for all engines, and applies only to CALIBRATED engines. UNCALIBRATED engines (all of them today) are not gated; their outcome is reported with the UNCALIBRATED caution. The Layer 1 adapter now sends `decision_confidence = max(p, 1-p)` like any other engine.
4. **Layer 1 stays UNCALIBRATED on the platform** (registry empty); its p(fake) is shown as a labelled raw score and `confidence` stays null.
5. **`OOD_THRESHOLD` is now ignored** and there is no FAMILIAR/UNFAMILIAR state at all (summary logic for a future calibrated one is kept but inert).
6. **Numbers from the repo, not the brief, where they differ**: Wan 2.6 is flagged ~12% (m40, 12k checkpoint; the brief's 14% is the 6k candidate), false-positive range 0.01 to 0.28 (not 0.04). The brief's ~0.39 logit encoder shift is confirmed by `reports/m44-encoder-build-effect.md`; `docs/LAYER1_USAGE.md` still says <=0.027 and is out of date.
7. **Removed the words REAL / FAKE / AUTHENTIC / SYNTHETIC from the decorative particle field** (it looked like a REAL/FAKE verdict cloud); replaced with FRAMES / AUDIO / MOTION / METADATA.
8. **Relabelled the "raw score"**: for DeepFakeBench and AASIST the stored `raw_score` is the engine's certainty in its own outcome (max(p, 1-p)), so "0.96" beside NOT DETECTED looked like a high fake score. The UI and PDFs now say what it is. The server field name `raw_score` is unchanged.
9. **Sanitised the ffprobe error** shown for corrupt uploads (it exposed the server's absolute upload path and command line).
10. Layer 1 service also accepts `{video_path}` JSON as specified, in addition to the streamed body the other engines use.
11. Used `git diff layer1-v1.1 HEAD -- src` (empty) rather than checking out the tag; dfd-v2 HEAD is 13 commits past the tag but its inference code is identical. Nothing in dfd-v2 or the data root was modified (dfd-v2 `git status` shows only a pre-existing untracked .DS_Store).

## What failed, with the error
- Playwright hung twice for 5 to 10 minutes: (a) the first time, `ol.engines li` also matched the new nested limitation `<li>`s and a locator waited forever (the config had no action timeout); fixed with `ol.engines > li` and a 30 s action timeout. (b) once the API was restarting (`node --watch`) mid-upload right after I edited server code. No product defect.
- A test I wrote used `openSet` before declaring it, and another used `await` in a non-async callback; both fixed.
- My own log: I first wrote guessed time ranges and duplicated entries from a command run twice; corrected to real clock times.
- Not attempted because nothing is installed and installing was out of scope: a real **C2PA** verifier (no `c2patool`, no `c2pa` Python module) and a real **SyncNet** (no weights). Both remain labelled placeholders / not configured.
- No step failed twice; nothing in Layer 1 failed.

## What is left, in priority order
1. **Review this branch** and decide on merging. Check items 3, 4 and 5 under decisions in particular.
2. **Decide whether Layer 1 should ever be CALIBRATED on the platform.** Its false-positive rate on real video varies from 0.01 to 0.28 by source, so a single registry mapping would overstate it. I would not register one yet.
3. **Pin or recalibrate the encoder build** wherever this runs next: a different ffmpeg/libx264 flips ~8.5% of the real FF++ videos tested in m44. The guard warns; it does not fix.
4. **Real SyncNet and C2PA engines** (need weights / `c2patool` or `c2pa-python`).
5. **`raw_score` semantics**: the platform field means different things per engine (certainty in the outcome vs p(fake)). Consider per-engine labels set by the adapters (Layer 1 already does) or renaming the field.
6. Rewrite `docs/demo-script.md` for the new UI (it has a staleness banner, but panel names are old).
7. UI polish I did not do: the particle brain shows faintly behind text on the results page (legible, but busy in light mode); no mobile-viewport test; bundle is ~1.1 MB (three.js + jsPDF, unsplit); `prefers-reduced-motion` and keyboard paths were not tested.
8. Known gaps unchanged: no auth or rate limiting, uploads never deleted (the Layer 1 service listens on 127.0.0.1 only).

## Things I think are wrong with the design but did not change
- **Layer 1 is registered as Face / Spatial** (design doc 6.4) although it scores the whole clip (scene + face data). A clip with no face still gets a "Face" Layer 1 result, and it is grouped with DeepFakeBench, so the platform reports a same-domain "disagreement" between them on the deepfake clip. That is arguably correct (both claim to see the face forgery) but the label overstates Layer 1's face coverage. It also touches rule 5 (do not route on face presence).
- **A bright green "NOT DETECTED" for Layer 1 reads as reassurance** even with limitations printed below it. The verdict colour is shared across engines; a weak-evidence engine may deserve a visually muted NOT DETECTED.
- **The summary line is driven by uncalibrated engines**: "Multiple independent signals detected" on the deepfake clip counts DeepFakeBench and AASIST, while Layer 1 (a third engine) disagrees. The disagreement notice is shown, but the summary does not mention it.
- **The platform's generic low-confidence gate (`ENGINE_MIN_CONFIDENCE`) means different things for different engines**; it is only meaningful where `confidence` is the engine's certainty in its own call.
- Layer 1's `ood_score` is still stored, shown and exported for every result even though it should not be interpreted. I kept it for transparency as the brief asks, but it invites misreading.

---

## Session log (chronological, as written during the run)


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

## Extras after Phase 6 ("if you finish early")
- Error-path tests against the running API (`server/test/error-paths.live.test.js`, skipped when the API is down): oversize upload (413, clear message, no partial file left), wrong extension, over-long query, corrupt video (job FAILED with a readable reason, results 409), unknown ids 404. All pass. They exposed one defect: the corrupt-file error leaked the server path and the ffprobe command line; now sanitised (`probe()` in `analyzer.js`), asserted in the test, and covered by a UI test.
- Per-engine latency in the audit panel.
- The engine-disagreement notice (the platform already computes `report.disagreements`) was missing from the new UI; added to the results page and the client PDF.
- Skipped: SyncNet and C2PA beyond placeholder (no weights / no `c2patool` or `c2pa` module on the machine; installing is outside the brief).
- Frame strip and waveform were done in Phase 4, so they did not need the early-finish slot.


## Follow-up: confidence gate corrected (exception withdrawn)
- The earlier decision "Generic low-confidence gate bypassed for Layer 1" is **withdrawn**. Reason: the gate's input was inconsistent, not Layer 1 special. Layer 1's `confidence` field is threshold-relative (0.19 for a real call at p(fake) 0.81, which is not confidence in the decision). The right input is confidence in the stated decision, `max(p, 1-p)`, which is what AASIST and DeepFakeBench already send.
- Change (`server/src/normalize.js`): decision confidence = explicit `decision_confidence`/`calibrated_confidence`/`confidence` if present, else `max(p, 1-p)` from a p(fake)-style score. The gate (`ENGINE_MIN_CONFIDENCE`) applies only when `calibration === 'CALIBRATED'`. An UNCALIBRATED engine is never gated.
- Consequence to be aware of: the registry is empty, so the gate currently gates nothing. Previously a marginal uncalibrated read (e.g. AASIST 0.5767) became INCONCLUSIVE; it is now reported as DETECTED/NOT_DETECTED with the UNCALIBRATED caution. Tests: `normalize.test.js` (both paths, using a temporarily registered calibration), `aasist.test.js`, `layer1-engine.test.js`.
- Clip 2 investigation written up in `docs/layer1-clip2-miss.md` (report only).
- dfd-v2 `docs/LAYER1_USAGE.md` cross-build tolerance corrected to m44 in dfd-v2 commit `fb0dc95` (docs-only, local on main, not pushed, no tag moved). The earlier note here that it "is out of date" is now resolved.

---
# Session 3 log (follow-up brief: gate redesign, model zoo, metadata, C2PA)

## Phase 0
- 0.1 **dfd-v2 push of `fb0dc95`: REJECTED, not pushed.** `origin/main` moved: ASUS pushed `899d0ea` and `24d487b` (m41-m44 scripts, m47 ASUS cleanup; no overlap with my file). Fixing it needs a merge commit on shared main (rebase and force-push are forbidden by the rules), which goes beyond "push this commit", so I did nothing further. Local dfd-v2 `main` is 1 ahead, 2 behind. To publish: `git pull --no-rebase` then `git push` in dfd-v2 (a clean merge: disjoint files).
- 0.2 **Gate redesign** (supersedes the previous follow-up: "UNCALIBRATED engines are not gated at all" is withdrawn).
  - CALIBRATED: calibrated confidence in the stated decision >= 0.6 (unchanged).
  - UNCALIBRATED: normalised margin from the engine's own boundary >= `ENGINE_MIN_MARGIN` = **0.2**, else INCONCLUSIVE with "marginal read, uncalibrated". Chosen so it equals the 0.6 confidence gate for a two-class engine (confidence = 0.5 + margin/2) and so both required cases hold.
  - Margins: AASIST and DeepFakeBench `2|p-0.5|` (AASIST 0.5767 -> 0.153 -> INCONCLUSIVE). Layer 1: `min(1, |logit - 1.963| / 4)`; clip 2 (logit -2.6165) -> 1.0, reported NOT_DETECTED; marginal band is logit 1.163 to 2.763. Saturation at 4 logits is my choice; the 0.8-logit band is about twice the ~0.39 cross-build offset.
  - Consequence: a Layer 1 real call just under its threshold (e.g. logit 1.9) is now INCONCLUSIVE rather than NOT_DETECTED.
  - AASIST test reverted to its original (INCONCLUSIVE). CLAUDE.md and the AASIST README updated.

## Phase 1: DeepFakeBench model zoo
- Candidates in the brief's order: EfficientNet-B4, UCF, SPSL, SRM, RECCE, CORE, F3Net. All three first-choice checkpoints downloaded from release v1.0.1 and **strict-loaded with 0 missing and 0 unexpected keys**: `effnb4_best.pth` (74cbd82d...), `ucf_best.pth` (4afa2517...), `spsl_best.pth` (7305d660...). Nothing failed to download, so SRM, RECCE, CORE and F3Net were not attempted (their weights are in the same release).
- Backbones: the official configs load ImageNet backbones from a fixed path. Xception from release v1.0.0 `pretrained.zip` (only `xception-b5690688.pth` extracted); EfficientNet-B4 from the EfficientNet-PyTorch 1.0 release (`efficientnet-b4-6ed6700e.pth`; its SHA-256 starts with the hash in its filename). All under the gitignored `deepfakebench-service/weights/`; nothing committed.
- Service: one process hosts all four (`/score/<name>`); the official `detectors/__init__` imports every video model (slowfast, fvcore), so the three detector modules are imported through a stub package instead. Extra deps installed in the service's own `.venv` (not dfd-v2). Faces are extracted once per upload and shared by a small hash-keyed cache.
- UCF: the official `forward(inference=True)` needs labels and accumulates state, so it is scored through the shared-forgery head (`classifier` then `head_sha`), which is exactly what its inference path uses.
- Engines: `face.spatial.deepfakebench_effnb4`, `face.spatial.deepfakebench_ucf`, `face.frequency.deepfakebench_spsl`, each with its own URL, timeout, card, timing and raw score. Not averaged, voted or fused. All UNCALIBRATED. Limitations (carried on every DeepFakeBench engine including Xception): FF++ c23 training, expected failure on commercial generators, cross-method generalisation weak, and that the four share one training set so agreement is not independent corroboration.
- Runtime: the engines already run concurrently (`runEngines`). Cold run on clip 2: all four detectors in 15.1 s wall. No analysis came near 3 minutes, so nothing was changed.
- Disagreement notice (1.4): now lists every engine by outcome (DETECTED / NOT DETECTED / INCONCLUSIVE) with an explicit "not a vote" statement; no tally, majority or score is produced. The summary line counts domains, not engines, so extra agreeing face engines cannot upgrade it (tested).
- Health: `/health` detail now names the right detector per engine and goes offline if a detector isn't loaded.
- Verdicts: see `docs/engines-demo-clips-phase1-2026-10-30.json`. Clip 2: Xception, UCF and SPSL DETECTED, EfficientNet-B4 and Layer 1 NOT_DETECTED. Clip 1 (real): all face engines NOT_DETECTED. Clip 3 (no face): all four DeepFakeBench engines INCONCLUSIVE (no face).

## Phase 2: container / metadata forensics engine
- New built-in engine `metadata.container.forensics` (`server/src/metadata-forensics.js`), domain "Container metadata". Reads ffprobe, exiftool (installed via `brew install exiftool`, 13.55) and the first 4 MB of the file for an embedded x264 encoder signature. No pixels, no audio.
- Checks, each reported as a named anomaly: `SOFTWARE_ENCODER_TAG`, `REENCODE_SIGNATURE`, `NO_CAMERA_METADATA`, `NO_CREATION_TIME`, `EXACT_INTEGER_DURATION`, `VARIABLE_FRAME_RATE`, `STREAM_DURATION_MISMATCH`. Always listed as observations: container, codec/profile, resolution, frame rate, pixel format, duration, bitrate, audio. I did not add a list of "known generator default strings": I have none that I can verify, so encoder strings are reported verbatim and not matched against generators.
- Verdict: NOT_DETECTED when no check fires, INCONCLUSIVE with the anomalies listed otherwise. DETECTED is impossible: the engine never returns it and `normalize.js` rejects it independently (`never_detected`, tested). The Paper 1 reasoning is in the limitations text, near-verbatim from the brief, and travels with every result, the UI card and both PDFs.
- **Decision for review: it is excluded from the summary line and counts** (`summary_excluded`). Reason: INCONCLUSIVE is its normal result on ordinary files (all three demo clips fire 3 to 4 anomalies, because they pass through ffmpeg), and counting it as an inconclusive engine would drag headlines toward "Insufficient engine coverage". It is still a full card, listed in the report and PDFs.
- **CLAUDE.md rule 4 amended** ("metadata is audit info only"): the exception is stated there. The audit-panel note was reworded to match.
- Evidence limit raised 10 -> 24 to fit anomalies plus observations.
- All three demo clips: INCONCLUSIVE. Clip 1: SOFTWARE_ENCODER_TAG, REENCODE_SIGNATURE, NO_CAMERA_METADATA, NO_CREATION_TIME. Clip 2: SOFTWARE_ENCODER_TAG, NO_CAMERA_METADATA, NO_CREATION_TIME. Clip 3: same four as clip 1. (`docs/engines-demo-clips-phase2-2026-10-30.json`.) The real-person clip and the disclosed deepfake produce the same kind of result, which is the point: this engine does not discriminate.

## Phase 3: C2PA provenance (real engine)
- Installed `c2patool` 0.27.22 (`brew install c2patool`). The placeholder is replaced by `provenance.semantic.c2pa` (`server/src/c2pa.js`), no longer a placeholder.
- Verdicts: valid and intact manifest -> NOT_DETECTED (finding names the trust state, signer, claim generator and actions); no manifest, unsupported format (e.g. WebM), invalid or tampered manifest, tool error -> INCONCLUSIVE with the reason. Never DETECTED (engine and normalizer both enforce it). The card's limitations lead with "Absence of Content Credentials is not evidence of forgery or manipulation."
- Tested against real c2patool output, not a mock: I signed a synthetic asset with the public c2pa-rs test certificate (in a temp directory; the test key and certificate were not copied into the repo), saved c2patool's actual JSON for the valid and byte-flipped (`assertion.bmffHash.mismatch`, state Invalid) cases as `server/test/fixtures/c2pa/*.json` (no keys in them), and ran the live path on signed, tampered and demo files. The three demo clips: clips 1 and 3 "No Content Credentials found" (INCONCLUSIVE), clip 2 (WebM) "format cannot be read" (INCONCLUSIVE).
- **Decisions for review:** (1) A manifest that declares the content machine-generated (IPTC `trainedAlgorithmicMedia` and similar) is still NOT_DETECTED as you specified, but carries a prominent warning that this only means the credentials are intact. I think that mapping is questionable for that one case; it is a one-line change in `c2pa.js` if you want INCONCLUSIVE or a dedicated state. (2) With no trust list configured, a valid manifest from an unknown signer is NOT_DETECTED and described as "valid, but the signing certificate is not on a trust list". (3) Like the metadata engine it is `summary_excluded`: absence is the common case and should not drag the headline.
- Health: built-in engines now report Live only if their tools are on PATH (`c2patool`, `ffprobe`), and name what is missing otherwise.

## Phase 4: verification
- `npm test`: 92 pass, 0 fail, 0 skipped. `vite build`: OK. `npm run preflight`: READY, 0 failing, 0 warnings (11 engines listed, 10 Live, SyncNet awaiting by design). Playwright: 3 of 3 pass, including new assertions: Face group has exactly 5 separate engine cards, shared "share one training set" limitation visible, anomalies listed on the metadata card, C2PA "not evidence of forgery" text, the disagreement notice says "not a vote", and no majority/consensus/vote wording anywhere.
- All three clips end to end, cold face cache, wall time from upload to COMPLETED: clip 1 11.0 s, clip 2 16.0 s, clip 3 2.0 s (`docs/engines-demo-clips-cold-2026-10-30.json`, with per-engine `duration_ms`). The four DeepFakeBench detectors take 9 to 16 s each and run concurrently. No analysis approached 3 minutes. The recorded sample was refreshed from the clip 2 run.
- **Results page was 8.7k px tall and unreadable at 11 engines** (a full-page screenshot failed outright). Changes: engines are grouped by modality (Face, Audio, Cross-modal, Container metadata, Provenance, Context) with group headings and a jump-link row in the sidebar. Within a multi-engine group the cards are compact (name and verdict on one line). Text carried identically by several engines is shown once per group, with a block that names exactly which engines it applies to, instead of being repeated; nothing is removed (Layer 1's limitations stay on its own card, always visible). Page height is now about 7.6k px, still long mainly because of Layer 1's limitations, the frame strip and the audit panel.
- Screenshots: `docs/screenshots/2026-10-30/phase4/`.

---
# Session 4 log (follow-up: dfd-v2 push, C2PA mapping, coverage math, UI tidy, context panel)

- **dfd-v2 push (done):** `git pull --no-rebase` then `git push` in dfd-v2. Merge commit `b23d951` on main (disjoint files from the ASUS commits `899d0ea`, `24d487b`); `git diff layer1-v1.1 HEAD -- src pyproject.toml` still empty; no tag created or moved.
- **C2PA mapping change (supersedes Phase 3's "never DETECTED"):** a valid, signature-verified manifest declaring `trainedAlgorithmicMedia` is now DETECTED, with the signer shown and the finding and limitations stating it is a signed declaration by the producer, not a pixel-based inference. Only an unmixed `trainedAlgorithmicMedia` counts as "substantially AI-generated" (my reading of the brief). `compositeWithTrainedAlgorithmicMedia`, `algorithmicMedia`, `compositeSynthetic`, `trainedAlgorithmicData` (the "edited with AI tools" family) are quoted verbatim in a NOT_DETECTED finding. The normalizer accepts C2PA DETECTED only with `declared_ai_generated: true`, so no adapter bug can produce one. A tampered manifest claiming AI generation is INCONCLUSIVE (signature must verify); an untrusted signer still DETECTED but the trust state is stated. DETECTED from C2PA is counted in the summary line (other C2PA results stay out of it). Metadata and C2PA no longer carry the "uncalibrated model output" caution (neither is a model). Fixtures are real c2patool output from assets signed with the public c2pa-rs test certificate (key not in the repo).
- **Coverage math (item 3):** coverage is now assessed only for modalities present in the clip. Findings carry `inconclusive_reason` (`not_applicable`, `unavailable`, `failed`, `marginal`, `out_of_range`, `absent`, `unverifiable`, `anomalies`) and `requires` (modalities the engine needs, from the registry). The DeepFakeBench service returns `applicability: NOT_APPLICABLE` when no face is found (older output with the "a face was found in only N" text is mapped the same way). Face presence comes from the face detectors (true if any gave a verdict, false if all said not applicable, unknown if none ran); audio from the container probe. Engines that need an absent modality are not counted, configured or not (SyncNet needs face and audio). `summary.not_applicable`, `summary.modalities` and an explanatory `coverage_note` are in the report, and the not-applicable engines are still itemised. Real gaps still count (tested). Per-clip tests in `server/test/coverage.test.js`.
- **UI tidy (item 4):** (a) the Confidence field is not rendered at all while no engine is calibrated (tested: zero `.conf` elements). (b) Layer 1's limitations are folded behind "Show all N limitations (M more)"; the closed-source and in-domain-recall points stay visible. I added the in-domain-recall limitation itself (it did not exist): at the operating threshold the frozen checkpoint detects 0.807 of its scene test fakes, 0.548 Mora (held out), 0.553 CoCoVideo test, 0.809 Jimeng (held out), 0.364 face test_seen, 0.495 face simswap (m40, 12k). The expander also applies to any other engine with more than 4 own limitations; PDFs and JSON still list all of them. (c) The container-metadata card opens with one sentence on why it exists and why it never reports DETECTED (`intro` in the registry). (d) Page height: 7,655 px before, **7,555 px after**, i.e. basically unchanged. The collapse saves little; the page is long because of the stacked groups, frame strip, waveform and audit panel, not the limitations. I did not go further without asking what to cut.
- **Stated deviation (item 5): UCF is scored through its shared-forgery head, not the official inference path.** The official `UCFDetector.forward(inference=True)` needs a `label` in its input dict and accumulates probabilities and labels in instance state (for its own metrics); it cannot be called on unlabelled video as is. TraceFrame therefore runs `features()`, then `classifier()`, then `head_sha` (the shared-forgery head) and takes `softmax(...)[:, 1]`. That is the same probability the official inference path computes (`prob_sha`), but it is not the official code path, I have not verified bit-equality against it, and it could affect UCF's numbers. Treat UCF's scores with that caveat. (Recorded earlier in the Phase 1 entry; stated here as a deviation.)
- **GDELT context panel (item 7), diagnosis before fixes.** (a) Direct GDELT call: HTTP 429 with the "limit requests to one every 5 seconds" text, still 429 after waiting 8 s (this IP is being limited; live queries cannot be verified right now). Through the API, a query already in the on-disk cache returned a full real result set (`status RETRIEVED`, `news_source cache`, 6 articles). (b) **The client was the broken layer**: the ported React client had no component that renders `report.context`, so results never appeared whatever the API returned (it was not in the overnight restore list). (c) Two server-side defects found while checking: GDELT sometimes answers HTTP 200 with a plain-text message, which was treated as "0 articles" and cached for 24 h (the cached empty "FIFA president slaps Lamine Yamal." entry is probably exactly that; it is in the gitignored `server/cache/gdelt/` and I left it, delete it to retry that query); and sentence-style queries with trailing punctuation are sent raw. Rate-limit retry and the 429 message do fire server-side. I did not change the timespan (unset, so GDELT's default applies) because I cannot verify a change against a live API right now.
- **Fixes:** new `Context.jsx` panel ("News context (GDELT)", region "News context") listing articles with links, source and date, whether results are live, cached or from an expired cache, rate-limit and error messages, and published fact checks if configured; always followed by the standing text: not a detection engine, never produces DETECTED, absence of coverage is weak evidence not evidence of fabrication, GDELT gaps for non-English and local news. Context stays outside the findings, so it is outside coverage math, and carries no verdict. Server: non-JSON GDELT replies are now errors and are not cached; queries are sanitised (`gdeltQuery`, Unicode letters kept). Tests: GDELT unit tests (text reply, empty answer, mapping, sanitising) and four Playwright tests (real non-empty cached result set, empty, rate-limited, not requested). Screenshots `docs/screenshots/2026-10-30/phase5/08-context-panel.png` and `09-context-panel-empty.png`.
- **Verification (item 6):** all three clips run live (`docs/engines-demo-clips-session4-2026-10-30.json`). Headlines: clip 1 "No signals detected by the engines that ran (uncalibrated)"; clip 2 "Multiple independent signals detected"; **clip 3 "Signals detected in one domain; others inconclusive"** (2 applicable engines: Layer 1 NOT_DETECTED, AASIST DETECTED; 5 not applicable). Recorded sample refreshed.

---
# Session 5 log (C2PA trust, page height, GDELT cache, mobile and accessibility)

- **C2PA trust reversal (supersedes session 4's C2PA rule):** DETECTED now requires a verified signature AND a trusted signer (c2patool state `Trusted`). A valid signature from an untrusted or unknown signer asserting `trainedAlgorithmicMedia` is INCONCLUSIVE (`inconclusive_reason: untrusted_declaration`): the card opens with `DECLARATION QUOTED: "c2pa.created / trainedAlgorithmicMedia", signed by <signer>` and explains that without a trust chain such a manifest cannot be distinguished from one attached to authentic footage to discredit it. The normalizer accepts C2PA DETECTED only with `declared_ai_generated` and `signer_trusted` both true. Trust anchors come only from `C2PA_TRUST_ANCHORS` (passed as `c2patool FILE trust --trust_anchors ...`); no trust list is bundled or auto-downloaded, because which issuers to trust is the operator's decision. **Consequence: with the default (no trust list) a C2PA DETECTED cannot occur.** Tests use real c2patool output: untrusted (`ai-generated.json`) and Trusted (`ai-generated-trusted.json`, produced by trusting the public test CA, which exists only in a temp directory).
