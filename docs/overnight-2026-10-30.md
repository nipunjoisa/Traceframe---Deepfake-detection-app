# Overnight session 2026-10-30 (unattended)

Branch: `layer2-overnight-2026-10-30`. Started 2026-10-29 22:05 IST.

## Decisions taken
- Layer 1 service port: the brief says 9100, but AASIST already owns 9100 (`npm run aasist`). Layer 1 uses **9300** instead.

- Brain background words: the design's particle field used the words REAL / FAKE / SYNTHETIC / AUTHENTIC as decoration. Replaced with FRAMES / AUDIO / MOTION / METADATA (rule: no REAL/FAKE verdict-like text anywhere).
- "Raw model score" label: for DeepFakeBench/AASIST the stored raw value is the engine's certainty in its own outcome (max(p, 1-p)), so "0.96" beside NOT DETECTED read like a high fake score. UI and PDF now say "Raw engine output ... the engine's own certainty in the outcome shown, uncalibrated; not a probability that the clip is fake". `normalize.js` was not changed (field name `raw_score` stays; flagged for Nipun).

- Brain background words: the design's particle field used the words REAL / FAKE / SYNTHETIC / AUTHENTIC as decoration. Replaced with FRAMES / AUDIO / MOTION / METADATA (rule: no REAL/FAKE verdict-like text anywhere).
- "Raw model score" label: for DeepFakeBench/AASIST the stored raw value is the engine's certainty in its own outcome (max(p, 1-p)), so "0.96" beside NOT DETECTED read like a high fake score. UI and PDF now say "Raw engine output ... the engine's own certainty in the outcome shown, uncalibrated; not a probability that the clip is fake". `normalize.js` was not changed (field name `raw_score` stays; flagged for Nipun).

## Phase 0 — safety and baseline (22:05)
- Repo: `/Users/nipunjoisa/LAYER 2 DFD/traceframe-mern` (server/ and client/ present).
- Committed all previous-session work as `84e398f` "Baseline: port Flask UI design to React client" on `main`, then branched.
- Node v26.12.1, npm 11.20.0, MongoDB up (pid 715).
- Preflight: READY, 0 failing. Live: DeepFakeBench, AASIST, Whisper. Offline (expected): Layer 1, SyncNet, C2PA. Ports 5173/8000/9000/9100/9200 listening.

## Phase 1 — verify the new UI (22:20)
- Stack was already up from earlier (`npm run demo`), preflight READY.
- Installed `@playwright/test` in the client workspace + chromium. Config `client/playwright.config.js` uses swiftshader flags so WebGL works headless.
- `client/e2e/smoke.spec.js`: upload slide -> pick 1_real_face.mp4 -> loading -> results (real API) -> verdict-label assertions -> no fused-score/REAL-FAKE text -> theme toggle -> PDF download -> no console errors. PASSES (~20 s). Screenshots in `docs/screenshots/2026-10-30/`.
- Verdicts: upload OK, loading OK (real stage chips, brain + scanline), results OK (dark and light), PDF export OK (download fired, no error).
- Defects found and fixed: the two decisions above.

## Phase 1 — verify the new UI (22:20)
- Stack was already up from earlier (`npm run demo`), preflight READY.
- Installed `@playwright/test` in the client workspace + chromium. Config `client/playwright.config.js` uses swiftshader flags so WebGL works headless.
- `client/e2e/smoke.spec.js`: upload slide -> pick 1_real_face.mp4 -> loading -> results (real API) -> verdict-label assertions -> no fused-score/REAL-FAKE text -> theme toggle -> PDF download -> no console errors. PASSES (~20 s). Screenshots in `docs/screenshots/2026-10-30/`.
- Verdicts: upload OK, loading OK (real stage chips, brain + scanline), results OK (dark and light), PDF export OK (download fired, no error).
- Defects found and fixed: the two decisions above.
