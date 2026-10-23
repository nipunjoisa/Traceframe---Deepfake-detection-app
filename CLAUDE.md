# TraceFrame MERN — Layer 2 (Deepfake Detection V2)

## Why
Layer 2 is the forensic orchestration platform: **Upload → Analyse → Report**. It dispatches a video to independent detection engines and reports *what was checked, by which engine, what each found, and how certain it is*. It is NOT itself a detector. Layer 1 (the CLIP research model) is just one swappable engine behind a contract.

Authoritative design: `docs/LAYER2_Platform_Design_Document_FINAL.docx` (v2.0). Read the relevant section before changing behavior; if code and doc conflict on a platform matter, the doc wins.

## What (map)
- `client/` — React + Vite single page (`src/main.jsx`, `style.css`): upload, optional news search, progress, results, report download. Dev: http://localhost:5173
- `server/src/index.js` — Express API: uploads, background jobs, status/results, PDF/JSON reports
- `server/src/analyzer.js` — FFprobe metadata, SHA-256, engine calls, GDELT news search
- `server/src/models/Analysis.js` — Mongo job record: QUEUED → PROCESSING → COMPLETED | FAILED
- `docker-compose.yml`, `Dockerfile`, `.env.example` — API + MongoDB; model service URLs are configured in `.env`
- Detection models (CLIP, DeepFakeBench, AASIST, SyncNet) are **separate services** reached by URL. No detection model code lives in this repo.
- `deepfakebench-service/` — Python FastAPI wrapper of the official SCLBD/DeepfakeBench Xception detector + FF++ c23 weights + dlib alignment (`deepfakebench-service/setup.sh`, then `npm run deepfakebench`). Always UNCALIBRATED; trained on FaceForensics++ only; missed one of two known deepfakes in testing.
- `scripts/` — `npm run demo` (start everything), `npm run preflight` (READY / NOT READY), `npm run demo:clips` (demo clips into gitignored `demo-clips/`). Engine status comes from real health checks (`server/src/health.js`).
- `aasist-service/` — Python FastAPI wrapper of the official clovaai/aasist model + ASVspoof2019 LA weights (`aasist-service/setup.sh`, then `npm run aasist`). Always UNCALIBRATED; validated only on ASVspoof2019 LA; known false positives on real-world speech. Do not tune thresholds to make results look better.
- `whisper-service/` — Python FastAPI + faster-whisper transcription service (`npm run whisper`). Whisper is context understanding (`context.semantic.whisper`, informational, status TRANSCRIBED), never a detection outcome, and is excluded from the summary counts.

## Non-negotiable rules (from the design doc)
1. **Never produce a single fused score or a REAL/FAKE label.** Findings are itemized per engine. Summary line uses only the fixed qualitative vocabulary (§10.4), no percentages.
2. **Three outcomes per engine: DETECTED / NOT_DETECTED / INCONCLUSIVE.** An unreachable, failed, or out-of-range engine is INCONCLUSIVE (with a reason), never NOT_DETECTED.
3. **NOT_DETECTED is not evidence of authenticity.** Always keep the standing note in the report.
4. **Metadata (duration, resolution, codec) is audit info only, never a forensic signal.**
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
Every result shown in `client/` must come from a real engine run through the API. The only exception is `client/src/samples/recorded-sample.json` (a snapshot of a real run, made with `npm run record-sample`), which must always be labelled "Recorded sample". Presenter mode (mouse side buttons) may overlay `recorded-sample.json` / `recorded-real-face.json`, but only under the visible "Simulated" banner and chips, and it must never write into the live result or the reports. Never hardcode detections or scores in components.

## Known gaps (don't silently work around; fix or flag)
- No auth or rate limiting; uploaded files are never deleted.
- Jobs left QUEUED/PROCESSING by a restart are marked FAILED at startup (`server/src/recovery.js`), not resumed.
- `CALIBRATION_REGISTRY` (`server/src/registry.js`) is empty, so every engine is UNCALIBRATED: outcomes are reported with an UNCALIBRATED badge and caution, and scores only as raw model scores. "No signals detected within validated ranges" therefore cannot appear yet; the uncalibrated variant is used instead.
- Open-set status is its own state (FAMILIAR | UNFAMILIAR | UNKNOWN once an ood_score exists; YET TO BE FINISHED while there is no ood_score), never DETECTED/NOT_DETECTED, and is not counted as a detection.
- Layer 1 has no frozen checkpoint; it reports INCONCLUSIVE "awaiting trained checkpoint". `OOD_THRESHOLD` is unvalidated.
- All adapter output goes through `server/src/normalize.js` (section 7 EngineFinding); never expose `result.engines[].response` directly.
- Code is dense, with long single-line logic; prefer readable multi-line edits when touching it.
