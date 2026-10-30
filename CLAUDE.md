# TraceFrame MERN — Layer 2 (Deepfake Detection V2)

## Why
Layer 2 is the forensic orchestration platform: **Upload → Analyse → Report**. It dispatches a video to independent detection engines and reports *what was checked, by which engine, what each found, and how certain it is*. It is NOT itself a detector. Layer 1 (the CLIP research model) is just one swappable engine behind a contract.

Authoritative design: `docs/LAYER2_Platform_Design_Document_FINAL.docx` (v2.0). Read the relevant section before changing behavior; if code and doc conflict on a platform matter, the doc wins.

## What (map)
- `client/` — React + Vite app (dev: http://localhost:5173), the Flask-template design ported to React. No router: `src/App.jsx` holds a `home | loading | results` view state.
  - `Home.jsx` (three slides: hero, how it works, upload; pager in `pager.js`), `Loading.jsx` (live pipeline stages from `GET /api/v1/analyses/:id`), `Results.jsx` (one row per engine, open-set card), `Panels.jsx` (run status, audit, standing note, download links), `Media.jsx` (frame strip, waveform), `Header.jsx` (theme toggle).
  - `report.js` maps the API report to display rows; `reportPdf.js` builds the client-side PDF (jsPDF); `api.js` wraps the API.
  - `design/app.css` is the compiled design CSS (Tailwind v4 output from the design project; edit by adding inline styles or classes already in it), `design/brain.js` the WebGL particle brain (three.js; `useBrain.js` mounts and destroys it).
  - `e2e/smoke.spec.js` (Playwright, `cd client && npx playwright test`) drives the real UI against the running stack; screenshots go to `docs/screenshots/<date>/`. Select engine rows with `ol.engines > li` (limitations are nested `li`).
- `server/src/index.js` — Express API: uploads, background jobs, status/results, PDF/JSON reports
- `server/src/analyzer.js` — FFprobe metadata, SHA-256, engine calls (with per-engine wall-clock timing), GDELT news search
- `server/src/metadata-forensics.js`, `server/src/c2pa.js` — built-in engines that read file metadata (ffprobe, exiftool) and C2PA Content Credentials (`c2patool`). Both are excluded from the summary line unless DETECTED (`summary_excluded`). The metadata engine never reports DETECTED (`never_detected`, enforced in `normalize.js`). C2PA reports DETECTED only when a valid, signature-verified manifest declares the content AI-generated (`trainedAlgorithmicMedia`): a signed declaration by the producer, not a pixel-based inference (`declaration_only`, needs `declared_ai_generated`). "Edited with AI tools" manifests are reported verbatim and stay NOT_DETECTED. Absence of credentials is INCONCLUSIVE and is not evidence of forgery.
- `server/src/layer1.js` — Layer 1 adapter: service first, one-shot subprocess fallback, schema validation, verdict mapping, limitations, encoder-build guard
- `services/layer1/` — the warm Layer 1 HTTP service (runs in the dfd-v2 venv; `npm run layer1`, port 9300)
- `server/src/models/Analysis.js` — Mongo job record: QUEUED → PROCESSING → COMPLETED | FAILED
- `docker-compose.yml`, `Dockerfile`, `.env.example` — API + MongoDB; model service URLs are configured in `.env`
- Detection models (CLIP, DeepFakeBench, AASIST, SyncNet) are **separate services** reached by URL. No detection model code lives in this repo.
- `deepfakebench-service/` — Python FastAPI wrapper of official SCLBD/DeepfakeBench detectors + FF++ c23 weights + dlib alignment (`deepfakebench-service/setup.sh`, then `npm run deepfakebench`). One process serves four detectors (Xception, EfficientNet-B4, UCF, SPSL; `/score/<name>`), registered as four SEPARATE engines. Never average, vote or fuse them; they share one training set, so agreement is not independent corroboration. Always UNCALIBRATED; trained on FaceForensics++ only; Xception missed one of two known deepfakes in testing.
- `scripts/` — `npm run demo` (start everything), `npm run preflight` (READY / NOT READY), `npm run demo:clips` (demo clips into gitignored `demo-clips/`). Engine status comes from real health checks (`server/src/health.js`).
- `aasist-service/` — Python FastAPI wrapper of the official clovaai/aasist model + ASVspoof2019 LA weights (`aasist-service/setup.sh`, then `npm run aasist`). Always UNCALIBRATED; validated only on ASVspoof2019 LA; known false positives on real-world speech. Do not tune thresholds to make results look better.
- `whisper-service/` — Python FastAPI + faster-whisper transcription service (`npm run whisper`). Whisper is context understanding (`context.semantic.whisper`, informational, status TRANSCRIBED), never a detection outcome, and is excluded from the summary counts.

## Layer 1 (frozen `layer1_v1`)
Layer 1 is the CLIP ViT-B/16 research model from the separate dfd-v2 project. It is a real engine here (`face.spatial.layer1`), one engine among several, never authoritative.
- **Frozen**: dfd-v2 tag `layer1-v1.1`; checkpoint `~/dfd-data/frozen/layer1_v1/best.pt`, SHA-256 `5b561418cebbc4940febddc1bc2c7786564049b5a04b2be78a1d8bbe617d50c8` (the service refuses to start, preflight fails, and the adapter rejects output on any other hash). Operating threshold logit 1.963, temperature 1.354. **dfd-v2 and `~/dfd-data` are read-only from this repo**: never modify, retag, retrain or re-encode anything there; do not install anything into the dfd-v2 venv.
- **Serving**: `npm run layer1` runs `services/layer1/service.py` inside `~/.venvs/dfd-v2` (standard-library HTTP; port **9300**, because AASIST owns 9100). `POST /analyse` takes the video bytes (or `{"video_path"}`) and returns the `layer1.infer/2` document; `GET /health` reports readiness, model version, checkpoint hash, ffmpeg / libx264 / torch / open_clip. `server/src/layer1.js` calls the service and, only if it is unreachable, runs `python -m dfd.infer` once. Timeouts, HTTP errors and schema rejects are INCONCLUSIVE with the reason (no fallback for those).
- **Mapping**: `decision` fake → DETECTED, real → NOT_DETECTED; error / unavailable / schema reject → INCONCLUSIVE. The adapter sends an explicit outcome, `decision_confidence = max(p, 1-p)` and a `margin`. **Two gates** (`normalize.js`): CALIBRATED engines are gated on calibrated confidence in the stated decision (`ENGINE_MIN_CONFIDENCE`, 0.6); **UNCALIBRATED engines are gated on a normalised margin from their own decision boundary** (`ENGINE_MIN_MARGIN`, 0.2), below which the result is INCONCLUSIVE ("marginal read, uncalibrated"). Uncalibrated engines are gated, not exempted. Margins: AASIST and DeepFakeBench `2|p-0.5|`; Layer 1 `min(1, |logit-1.963|/4)` (marginal within 0.8 logit of its threshold). Layer 1 stays UNCALIBRATED on the platform (empty `CALIBRATION_REGISTRY`): its temperature-scaled p(fake) is shown only as a labelled raw score, `confidence` stays null.
- **Limitations that must always be surfaced** (`LAYER1_LIMITATIONS` in `server/src/layer1.js`, carried on every Layer 1 finding as `limitations`, always visible on its UI card and in the PDF): closed-source commercial generators (Grok Imagine, Kling 3.0, Veo 3.1, Wan 2.6) are at chance (pooled AUC 0.483; ~12% of Wan 2.6 and <1% of the others flagged at the threshold), so **a Layer 1 NOT_DETECTED is weak evidence and never a clearance**; held-out generators within its own benchmarks AUC 0.93 / 0.84; false-positive rate on real video varies by source, 0.01 to 0.28 against a 0.05 target; single training seed; single face-data family; preliminary research model. Do not soften or drop these, and do not tune thresholds to make results look better.
- **Encoder build guard**: the r2 re-encode is only reproducible on the pinned build (ffmpeg 9.0.2, libx264 core 165 r3222 b35605a; reference constants in `layer1.js`). The adapter reads the build Layer 1 actually used from its provenance and, on any difference, attaches `warnings`: "Scores may shift by ~0.39 logit on a different encoder build; this result was produced on <build> against reference <build>." It warns and continues; it never blocks. Evidence: dfd-v2 `reports/m44-encoder-build-effect.md` (offset 0.39 mean, 1.75 max, 4 of 47 reals flip).
- **Unseen-content score (`ood_score`)**: validated and found to track dataset identity, not generator novelty (AUROC 0.64 closed-source fakes / 0.63 open-weight fakes / 0.63 reals; held-out generator 0.25). It is shown as a raw number on the open-set card, labelled `RAW SCORE ONLY, NOT INTERPRETED`, and must never be presented as evidence of an unseen generator. There is no FAMILIAR/UNFAMILIAR state and `OOD_THRESHOLD` is ignored.

## Non-negotiable rules (from the design doc)
1. **Never produce a single fused score or a REAL/FAKE label.** Findings are itemized per engine. Summary line uses only the fixed qualitative vocabulary (§10.4), no percentages.
2. **Three outcomes per engine: DETECTED / NOT_DETECTED / INCONCLUSIVE.** An unreachable, failed, or out-of-range engine is INCONCLUSIVE (with a reason), never NOT_DETECTED.
3. **NOT_DETECTED is not evidence of authenticity.** Always keep the standing note in the report.
4. **Metadata (duration, resolution, codec) is audit info only and never classifies a video.** The one exception is the container-metadata engine (`metadata.container.forensics`, `server/src/metadata-forensics.js`): it REPORTS anomalies (encoder strings, missing camera data, integer durations, re-encode signatures) and may only return NOT_DETECTED or INCONCLUSIVE, never DETECTED (enforced in the engine and again in `normalize.js` via `never_detected`). The C2PA engine is the one provenance exception, see below. Our own research found metadata separates real from fake on benchmarks only through leakage. It is excluded from the summary line (`summary_excluded`).
5. **Skip engines only when structurally inapplicable** (e.g. no audio track). Face presence must not route between face and full-scene engines.
6. **Label every placeholder** (e.g. C2PA stub, heuristics) as a placeholder in code, API output, and the report.
7. Every finding carries engine id, version, and calibration status (CALIBRATED / UNCALIBRATED / UNKNOWN). Raw third-party output is wrapped, never passed through.
8. Never add open 1:N face identification of private individuals. Don't modify Layer 1.

Engine finding shape: design doc §7.

## How
- Run: `docker compose up` (API + MongoDB); client via its own `package.json` dev script. Check `package.json` scripts and `.env.example` for current commands and variables rather than assuming.
- Requires FFmpeg/FFprobe available to the server.
- Verify changes by running a real upload end to end and checking the resulting job status and report. Run `npm test` (node:test, in `server/test/`; the recovery test uses a throwaway `traceframe_test` DB on local MongoDB). Add tests alongside any non-trivial change.
- Google Fact Check needs an API key; GDELT does not.

## Front end rule
Every result shown in `client/` must come from a real engine run through the API. The design's original loading/results pages were scripted (fake progress, result chosen by a mouse button, random confidences); none of that exists here and it must not come back. The only exception is `client/src/samples/recorded-sample.json` (a snapshot of a real run, made with `npm run record-sample`), which must always be labelled "Recorded sample". Never hardcode detections or scores in components.

## Known gaps (don't silently work around; fix or flag)
- No auth or rate limiting; uploaded files are never deleted.
- Jobs left QUEUED/PROCESSING by a restart are marked FAILED at startup (`server/src/recovery.js`), not resumed.
- `CALIBRATION_REGISTRY` (`server/src/registry.js`) is empty, so every engine is UNCALIBRATED: outcomes are reported with an UNCALIBRATED badge and caution, and scores only as raw model scores. "No signals detected within validated ranges" therefore cannot appear yet; the uncalibrated variant is used instead.
- Open-set card: `RAW SCORE ONLY, NOT INTERPRETED` (Layer 1 returned an `ood_score`) or `NOT AVAILABLE` (it did not). Never DETECTED/NOT_DETECTED and never counted. See the Layer 1 section for why.
- Layer 1 is frozen and live but weak on out-of-benchmark generators; it missed the disclosed deepfake `2_deepfake_face.webm` that DeepFakeBench and AASIST detect. Its cross-machine results depend on the encoder build.
- All adapter output goes through `server/src/normalize.js` (section 7 EngineFinding); never expose `result.engines[].response` directly.
- Code is dense, with long single-line logic; prefer readable multi-line edits when touching it.
