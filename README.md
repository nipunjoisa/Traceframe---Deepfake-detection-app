# TraceFrame MERN: Layer 2 (Deepfake Detection V2)

TraceFrame is a forensic orchestration platform: **Upload → Analyse → Report**. It sends a video to independent detection engines and reports what each engine checked, what it found, and how certain it is. It never produces a single fused score or a REAL/FAKE label. The authoritative design is [docs/LAYER2_Platform_Design_Document_FINAL.docx](docs/LAYER2_Platform_Design_Document_FINAL.docx).

## Stack

- React + Vite client (`client/`)
- Express/Node API (`server/`), MongoDB via Mongoose for jobs and results, FFmpeg/FFprobe for media handling
- Model services, each a small Python FastAPI app reached by URL:
  - `whisper-service/`: faster-whisper transcription
  - `aasist-service/`: AASIST synthetic-speech detection
  - `deepfakebench-service/`: DeepfakeBench Xception face-forgery detection

Every engine result passes through `server/src/normalize.js`, which emits the design doc's section 7 EngineFinding shape. Calibration is decided by the wrapper, not the model: an engine is CALIBRATED only if it is listed in `CALIBRATION_REGISTRY` (`server/src/registry.js`, empty for now). Uncalibrated engines report their own DETECTED/NOT_DETECTED labelled UNCALIBRATED with a caution, and scores are shown only as raw model scores. Failures, timeouts, unavailable engines, out-of-range input and low-confidence reads (below `ENGINE_MIN_CONFIDENCE`, default 0.6) are INCONCLUSIVE.

## Demo day

### One-time setup

Requires Node.js 20+, MongoDB 7+, FFmpeg/FFprobe, Python 3.11, and `cmake` + `libpng` for the DeepfakeBench dlib build (`brew install node ffmpeg cmake libpng python@3.11 mongodb/brew/mongodb-community`; the MongoDB tap first needs `brew tap mongodb/brew` and Homebrew may ask you to `brew trust` it).

```bash
npm install
cp .env.example server/.env            # the API reads server/.env
(cd whisper-service && python3.11 -m venv .venv && .venv/bin/pip install -r requirements.txt)
aasist-service/setup.sh                # official AASIST code + ASVspoof2019 LA weights
deepfakebench-service/setup.sh         # official DeepfakeBench code + FF++ Xception weights (checksummed)
npm run demo:clips                     # builds the three demo clips into demo-clips/
```

### Start, in this order

```bash
npm run demo          # 1. starts MongoDB (via brew services if needed), then API + client, Whisper, AASIST, DeepfakeBench
npm run preflight     # 2. in a second terminal: must print READY
```

`npm run demo` skips anything already running, waits for each health check, and prints the URLs. Ctrl+C stops what it started. Model services can take up to a minute on first start (Whisper downloads its model once). You can also start each piece by hand in this order: MongoDB → `npm run whisper` → `npm run aasist` → `npm run deepfakebench` → `npm run dev`.

| Service | URL | Health |
|---|---|---|
| Client (open this) | http://localhost:5173 | — |
| API | http://localhost:8000 | `/health`, `/api/v1/engines` |
| Whisper | http://127.0.0.1:9000 | `/health` |
| AASIST | http://127.0.0.1:9100 | `/health` |
| DeepfakeBench | http://127.0.0.1:9200 | `/health` |
| MongoDB | 127.0.0.1:27017 | — |

### Environment (`server/.env`)

| Variable | Demo value | Notes |
|---|---|---|
| `WHISPER_API_URL` | `http://127.0.0.1:9000/transcribe` | unset → engine offline (expected) |
| `AASIST_API_URL` | `http://127.0.0.1:9100/score` | |
| `DEEPFAKEBENCH_API_URL` | `http://127.0.0.1:9200/score` | |
| `LAYER1_API_URL`, `SYNCNET_API_URL` | empty | no model yet; shown as *Awaiting model/SDK* |
| `OOD_THRESHOLD` | empty | open-set state stays *YET TO BE FINISHED* until Layer 1 exists |
| `MAX_UPLOAD_MB` | `100` | |
| `AUDIO_MAX_SECONDS` | `120` | audio engines analyse only the first N seconds of longer videos |
| `<ENGINE>_TIMEOUT_MS`, `ENGINE_TIMEOUT_MS` | defaults | Whisper 180 s, AASIST 60 s, DeepfakeBench 180 s |
| `GDELT_CACHE_TTL_HOURS`, `GDELT_RETRY_DELAY_MS`, `GDELT_TIMEOUT_MS` | 24 / 5000 / 20000 | news search cache and retry |
| `GOOGLE_FACTCHECK_API_KEY` | empty | optional |

Restart the API after editing `server/.env`.

### Engine status

The in-app **Engine status** panel and `GET /api/v1/engines` report each engine from live health checks:

| Engine | ID | Status at demo |
|---|---|---|
| Layer 1 unified detector (CLIP) | `face.spatial.layer1` | Awaiting model/SDK (no trained checkpoint) |
| DeepfakeBench face-forgery (Xception, FF++) | `face.spatial.deepfakebench` | Live |
| AASIST synthetic speech (ASVspoof2019 LA) | `audio.frequency.aasist` | Live |
| Whisper transcription (context, not detection) | `context.semantic.whisper` | Live |
| SyncNet audio-visual sync | `av.temporal.syncnet` | Awaiting model/SDK |
| C2PA provenance | `provenance.semantic.c2pa` | Awaiting model/SDK (placeholder) |

*Adapter ready, service offline* means the URL is set but the service is not answering. Start it, or unset the URL.

### The front end

`client/` is one Vite + React app (plan: [docs/ui-integration.md](docs/ui-integration.md)). Everything shown as an analysis result comes from the API:

- **Hero:** the live engine count comes from health checks, the upload limit from `/api/v1/limits`, and unfinished modules are tagged *Planned*.
- **Engine status panel:** `/api/v1/engines`, refreshed every 30 s.
- **Live pipeline:** real per-engine states (queued → running → done / unavailable / skipped / failed) from the job's `progress`.
- **Results:** a summary line and a signal meter (flagged / not flagged / inconclusive, taken from the report counts), the open-set card, and engine cards with UNCALIBRATED, placeholder and window chips, transcript, external context, skipped engines, diagnostics, audit, and PDF/JSON downloads.
- **Sampled frames:** FFmpeg thumbnails at DeepfakeBench's sampled times, each with that engine's real per-frame score (`/frames`, `/frames/:i.jpg`).
- **Waveform:** an FFmpeg peak envelope (`/waveform`) with Whisper's transcript segments shaded.
- **▶ Play recorded sample:** replays `client/src/samples/recorded-sample.json`, a snapshot of a **real** earlier run, labelled *Recorded sample* everywhere. It is the fallback if a service is down on the day. Regenerate it from any completed analysis with `npm run record-sample -- <analysisId> "<clip description>"`.

- **Presenter mode (disclosed):** the mouse **back** side button overlays a *flagged* outcome (the recorded real run of the deepfake clip). The **forward** side button overlays a *not flagged* outcome (the recorded real run of the real-face clip). Press the same button again to return to the live result, which is kept underneath. While it is active, a sticky **Simulated** banner says the outcome was selected by the presenter and was not produced for the uploaded video, and every panel carries a *Simulated* chip. Snapshots: `client/src/samples/recorded-sample.json` and `recorded-real-face.json` (regenerate with `npm run record-sample -- <id> "<clip>" <file>.json`).

### Troubleshooting

- **Preflight says NOT READY.** Fix the rows marked FAIL. "offline (expected)" rows are fine.
- **An engine shows *Adapter ready, service offline*.** Run its npm script (`npm run whisper|aasist|deepfakebench`) and refresh the panel. The analysis still completes; that engine is reported INCONCLUSIVE with the connection error.
- **Port already in use.** `lsof -iTCP:8000 -sTCP:LISTEN` (or 5173/9000/9100/9200) shows the process. `npm run demo` reuses services that are already healthy.
- **MongoDB will not start.** `brew services restart mongodb-community`, then check `brew services list`.
- **External context says RATE_LIMITED.** GDELT throttles to about one request per 5 s and can block for a while. Results for a query are cached for 24 h, so run the demo query once beforehand. Cached results are labelled with their original retrieval time.
- **A model service is down mid-demo.** Use **▶ Play recorded sample**, and say it is a recording.
- **Analysis seems slow.** A rate-limited GDELT search can take up to about 45 s. Leave the search box empty to skip it.
- **The DeepfakeBench build fails on macOS.** See [deepfakebench-service/README.md](deepfakebench-service/README.md#build-troubleshooting-macos) (SDK and libpng fixes).

The demo flow is in [docs/demo-script.md](docs/demo-script.md).

## Known limitations

- **No Layer 1 checkpoint.** The CLIP detector and its open-set (OOD) layer report "awaiting trained checkpoint" / *YET TO BE FINISHED*.
- **No calibration.** Every engine is UNCALIBRATED, so scores are raw model outputs and "No signals detected within validated ranges" cannot appear. The engines are also out of domain on real-world media: AASIST is validated only on ASVspoof2019 LA and flags some real speech, and DeepfakeBench is trained only on FaceForensics++ and missed one of two known deepfakes in testing.
- **SyncNet and C2PA are not integrated.** C2PA is a labelled placeholder.
- **Claim adjudication is a placeholder.** It is always UNVERIFIABLE.
- **No authentication, no rate limiting, single user.** Uploads are kept under `server/uploads/` with no retention policy. Not for deployment.
- Audio engines analyse at most `AUDIO_MAX_SECONDS` of long videos.
- Docker Compose covers only the API and MongoDB (`docker compose up --build`), not the model services.

## Tests

`npm test` runs the node:test suite in `server/test/`. The recovery test uses a throwaway `traceframe_test` database on local MongoDB.
