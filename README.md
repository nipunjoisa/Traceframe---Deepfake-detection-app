# TraceFrame MERN: Layer 2 (Deepfake Detection V2)

TraceFrame is a forensic orchestration platform: **Upload → Analyse → Report**. It sends a video to separate detection engines and reports what each engine checked, what it found, and how certain it is. Every engine's verdict stays separate and there is no numeric combined score. An optional, labelled [AI analyst summary](#ai-analyst-summary) can add a written overall assessment. The authoritative design is [docs/LAYER2_Platform_Design_Document_FINAL.docx](docs/LAYER2_Platform_Design_Document_FINAL.docx).

## Stack

- React + Vite client (`client/`)
- Express/Node API (`server/`), MongoDB via Mongoose for jobs and results, FFmpeg/FFprobe for media handling
- Model services, each a small Python FastAPI app reached by URL:
  - `aasist-service/`: AASIST synthetic-speech detection
  - `deepfakebench-service/`: DeepfakeBench Xception face-forgery detection

Every engine result passes through `server/src/normalize.js`, which emits the design doc's section 7 EngineFinding shape. Engines report their own DETECTED/NOT_DETECTED, and scores are shown only as labelled raw model scores, never as probabilities or percentages. Calibration is not reported anywhere (owner decision, 24 Nov 2026); internally `CALIBRATION_REGISTRY` (`server/src/registry.js`) is empty, so every engine uses the margin gate below. Failures, timeouts, unavailable engines, out-of-range input and low-confidence reads (below `ENGINE_MIN_CONFIDENCE`, default 0.6) are INCONCLUSIVE.

## Demo day

### One-time setup

Requires Node.js 20+, MongoDB 7+, FFmpeg/FFprobe, Python 3.11, and `cmake` + `libpng` for the DeepfakeBench dlib build (`brew install node ffmpeg cmake libpng python@3.11 mongodb/brew/mongodb-community`; the MongoDB tap first needs `brew tap mongodb/brew` and Homebrew may ask you to `brew trust` it).

```bash
npm install
cp .env.example server/.env            # the API reads server/.env
aasist-service/setup.sh                # official AASIST code + ASVspoof2019 LA weights
deepfakebench-service/setup.sh         # official DeepfakeBench code + FF++ Xception weights (checksummed)
npm run demo:clips                     # builds the three demo clips into demo-clips/
```

### Start, in this order

```bash
npm run demo          # 1. starts MongoDB (via brew services if needed), then API + client, AASIST, DeepfakeBench
npm run preflight     # 2. in a second terminal: must print READY
```

`npm run demo` skips anything already running, waits for each health check, and prints the URLs. Ctrl+C stops what it started. Model services can take up to a minute on first start. You can also start each piece by hand in this order: MongoDB → `npm run aasist` → `npm run deepfakebench` → `npm run dev`.

| Service | URL | Health |
|---|---|---|
| Client (open this) | http://localhost:5173 | — |
| API | http://localhost:8000 | `/health`, `/api/v1/engines` |
| AASIST | http://127.0.0.1:9100 | `/health` |
| DeepfakeBench | http://127.0.0.1:9200 | `/health` |
| Layer 1 (frozen `layer1_v1`) | http://127.0.0.1:9300 | `/health` |
| MongoDB | 127.0.0.1:27017 | — |

### Environment (`server/.env`)

| Variable | Demo value | Notes |
|---|---|---|
| `AASIST_API_URL` | `http://127.0.0.1:9100/score` | |
| `DEEPFAKEBENCH_API_URL` | `http://127.0.0.1:9200/score` | |
| `LAYER1_API_URL` | `http://127.0.0.1:9300/analyse` | warm Layer 1 service; if unreachable the API runs `python -m dfd.infer` once (disable with `LAYER1_SUBPROCESS=off`; overrides `LAYER1_PYTHON`, `LAYER1_REPO`, `LAYER1_CHECKPOINT`) |
| `SYNCNET_API_URL` | empty | no model yet; shown as *Awaiting model/SDK* |
| `OOD_THRESHOLD` | empty | ignored: Layer 1's unseen-content score is reported raw and never interpreted |
| `MAX_UPLOAD_MB` | `100` | |
| `AUDIO_MAX_SECONDS` | `120` | audio engines analyse only the first N seconds of longer videos |
| `<ENGINE>_TIMEOUT_MS`, `ENGINE_TIMEOUT_MS` | defaults | AASIST 60 s, DeepfakeBench 180 s, Layer 1 120 s |
| `GDELT_CACHE_TTL_HOURS`, `GDELT_RETRY_DELAY_MS`, `GDELT_TIMEOUT_MS` | 24 / 5000 / 20000 | news search cache and retry |
| `GOOGLE_FACTCHECK_API_KEY` | empty | optional; see [Google fact-check key](#google-fact-check-key) |

Restart the API after editing `server/.env`.

### Google fact-check key

The News context panel can also list published fact checks from Google's Fact Check Tools API (`claims:search`). It is optional; without a key the panel says so in plain words.

1. In the Google Cloud console, create or pick a project and **enable the Fact Check Tools API** for it.
2. Create an API key (APIs & Services, Credentials) and **restrict it to the Fact Check Tools API**.
3. In the terminal that starts the demo: `export GOOGLE_FACTCHECK_API_KEY=...`, then `npm run demo`. (A value in `server/.env` also works; a bare `GOOGLE_FACTCHECK_API_KEY=` line with nothing after it counts as not set, and `.env` in the repo root is not read by the server.)

The panel tells these apart: not set up, key rejected, API not enabled, rate limited, could not be reached, and "worked, found no published fact checks" (common: most claims have not been fact-checked). Raw errors and the key are never shown or logged. `npm run preflight` reports whether a key is present; it does not call Google.

### Engine status

The in-app **Engine status** panel and `GET /api/v1/engines` report each engine from live health checks:

| Engine | ID | Status at demo |
|---|---|---|
| Layer 1 unified detector (CLIP ViT-B/16, frozen `layer1_v1`) | `face.spatial.layer1` | Live (`npm run layer1`); weak on commercial generators, see below |
| DeepfakeBench face-forgery (Xception, FF++) | `face.spatial.deepfakebench` | Live |
| AASIST synthetic speech (ASVspoof2019 LA) | `audio.frequency.aasist` | Live |
| SyncNet audio-visual sync | `av.temporal.syncnet` | Awaiting model/SDK |
| NVIDIA Synthetic Video Detector (hosted) | `fullscene.frequency.nvidia_svd` | Opt-in per upload; needs `NVIDIA_API_KEY`; see [below](#nvidia-synthetic-video-detector-hosted) |
| Gemini face-forgery read / full-scene read (hosted) | `face.semantic.gemini`, `fullscene.semantic.gemini` | Opt-in per upload; needs `GEMINI_API_KEY`; see [below](#google-gemini-hosted-opt-in-per-upload) |

*Adapter ready, service offline* means the URL is set but the service is not answering. Start it, or unset the URL.

### Layer 1

Layer 1 (the CLIP research model from dfd-v2, frozen at tag `layer1-v1.1`, checkpoint SHA-256 `5b561418…d50c8`) is a real engine. `npm run layer1` serves it from `services/layer1/` on port **9300** (it runs in `~/.venvs/dfd-v2`; nothing is installed into this repo, and dfd-v2 and `~/dfd-data` are never written to). `npm run demo` starts it with everything else and `npm run preflight` checks its checkpoint hash and health. Details and the rules for surfacing its limitations are in [services/layer1/README.md](services/layer1/README.md) and CLAUDE.md.

- Results: fake → DETECTED, real → NOT_DETECTED, error / timeout / schema reject → INCONCLUSIVE. Its score is shown as a labelled raw number.
- Every Layer 1 result carries its measured limitations (at chance on Grok Imagine, Kling 3.0, Veo 3.1, Wan 2.6; false-positive rate 0.01 to 0.28 by source; single seed). **NOT_DETECTED from Layer 1 is weak evidence, not a clearance.**
- Encoder-build guard: if the ffmpeg / libx264 build in use differs from the reference (ffmpeg 9.0.2, libx264 core 165), the result carries a warning that scores may shift by ~0.39 logit.
- The unseen-content score is shown raw on the open-set card and is not interpreted: it tracks dataset identity, not generator novelty.

### The front end

`client/` is a Vite + React app implementing the Flask-template design (hero / how it works / upload slides, live loading page, report). Everything shown as an analysis result comes from the API:

- **Loading:** real per-engine pipeline states from the job's `progress`; the percentage is settled stages over total.
- **Results:** one row per engine (verdict label, raw output labelled as such, caution, warnings, limitations), the open-set card, the **frame strip** (FFmpeg thumbnails at DeepFakeBench's sampled times with its per-frame scores), the **waveform**, the **run-status** panel (which engines ran, were unavailable or failed, with wall-clock time), the **audit** panel (ingestion SHA-256, ffprobe facts, engine / model versions, Layer 1 encoder build), and JSON and server-PDF downloads. A client-side PDF is built from the same rows.
- **▶ Recorded sample:** replays `client/src/samples/recorded-sample.json`, a snapshot of a **real** earlier run, labelled *Recorded sample*. Regenerate it with `npm run record-sample -- <analysisId> "<clip description>"`.
- **No numeric combined score and no bare REAL/FAKE label**; the smoke test asserts it. The optional AI analyst summary gives a labelled written assessment with no number.

### Scripts

`npm run demo` (start everything), `npm run preflight`, `npm run layer1|aasist|deepfakebench` (one service), `npm run demo:clips`, `npm run record-sample`, `node scripts/analyse-clips.mjs [--out file.json]` (run every demo clip through the real API), `npm test` (server), `cd client && npx playwright test` (UI smoke test against the running stack).

**`npm run demo:reset`** empties the demo data, for example before a demo. Stop the API first; it refuses to run otherwise. It prints what it will remove and waits for you to type `y`. It then moves everything in `server/uploads` and an export of the jobs and reports (`analyses.json`) to `~/traceframe-backups/<timestamp>/`, and clears them from the local database. It does not touch code, weights, `server/cache` (the news cache and saved frame thumbnails), `.env` or engine settings.

### Troubleshooting

- **Preflight says NOT READY.** Fix the rows marked FAIL. "offline (expected)" rows are fine.
- **No "Summarise with AI" button.** The feature is off unless the stack was started with `npm run demo:ai:local` (or `:claude`); plain `npm run demo` leaves it off. `npm run preflight` prints the "AI summary" line.
- **Summarise says the local AI is not running / the model is missing / still loading.** The panel now says which. Not running: `ollama serve`. Missing: `ollama pull qwen2.5:7b-instruct`. Loading: the first call after a start loads the model into memory; the API warms it at start-up (a tiny request that keeps it loaded for 30 minutes) and the panel shows "Warming the local model" meanwhile. The first call has a 120 s timeout (`NEWS_LLM_FIRST_TIMEOUT_MS`), later calls 30 s (`NEWS_LLM_TIMEOUT_MS`). "Could not be verified" means the model answered but its answer failed the validator; the audit panel lists why. Preflight says whether Ollama is reachable and whether the model is loaded.
- **An engine shows *Adapter ready, service offline*.** Run its npm script (`npm run aasist|deepfakebench|layer1`) and refresh the panel. The analysis still completes; that engine is reported INCONCLUSIVE with the connection error.
- **Port already in use.** `lsof -iTCP:8000 -sTCP:LISTEN` (or 5173/9000/9100/9200/9300) shows the process. `npm run demo` reuses services that are already healthy.
- **MongoDB will not start.** `brew services restart mongodb-community`, then check `brew services list`.
- **External context says RATE_LIMITED.** GDELT throttles to about one request per 5 s and can block for a while. Results for a query are cached for 24 h, so run the demo query once beforehand. Cached results are labelled with their original retrieval time.
- **A model service is down mid-demo.** Use **▶ Play recorded sample**, and say it is a recording.
- **Analysis seems slow.** A rate-limited GDELT search can take up to about 45 s. Leave the search box empty to skip it.
- **The DeepfakeBench build fails on macOS.** See [deepfakebench-service/README.md](deepfakebench-service/README.md#build-troubleshooting-macos) (SDK and libpng fixes).

The demo flow is in [docs/demo-script.md](docs/demo-script.md).

## Known limitations

- **Layer 1 is a preliminary research model.** At chance on commercial closed-source generators and it missed the disclosed deepfake demo clip; false positives on real video vary by source. Its unseen-content score tracks dataset identity, not generator novelty, so it is displayed raw and not interpreted.
- **Raw scores only.** Every score is a raw model output, not a probability. The engines are also out of domain on real-world media: AASIST is validated only on ASVspoof2019 LA and flags some real speech, and DeepfakeBench is trained only on FaceForensics++ and missed one of two known deepfakes in testing.
- **Claim adjudication is a placeholder.** It is always UNVERIFIABLE.
- **No authentication, no rate limiting, single user.** Uploads are kept under `server/uploads/` with no retention policy. Not for deployment.
- Audio engines analyse at most `AUDIO_MAX_SECONDS` of long videos.
- Docker Compose covers only the API and MongoDB (`docker compose up --build`), not the model services.

## Tests

`npm test` runs the node:test suite in `server/test/`. The recovery test uses a throwaway `traceframe_test` database on local MongoDB.


## Optional AI summary of news headlines

Off by default (`NEWS_LLM_ENABLED=false`); with it off nothing changes and the endpoint does not exist. When on, the news panel shows a **Summarise headlines (AI)** button. One click makes one call.

**How to start it** (stop any running `npm run demo` first; an API that is already up ignores the setting, and these commands tell you so):

| Command | Provider | Needs |
|---|---|---|
| `npm run demo:ai` | `stub`: canned text, labelled "STUB: canned text, not a real summary" | nothing |
| `npm run demo:ai:local` | `ollama`: local model, nothing leaves the computer (default `qwen2.5:7b-instruct`, about 5 GB; `qwen2.5:3b-instruct` is the smaller fallback via `NEWS_LLM_MODEL`) | `brew install ollama && ollama pull qwen2.5:7b-instruct` once |
| `npm run demo:ai:claude` | `anthropic` | `export ANTHROPIC_API_KEY=...` in your own terminal first; the command refuses to start without it and never takes the key as an argument |

`npm run preflight` prints one line with the active mode, for example `AI summary: ON, provider ollama, model qwen2.5:7b-instruct, reachable yes`, or `AI summary: OFF (start with npm run demo:ai)`.

- **Providers** (`NEWS_LLM_PROVIDER`): `stub` (default, canned text, no network), `anthropic` (key from `ANTHROPIC_API_KEY` in the environment, model `NEWS_LLM_MODEL`, default `claude-haiku-5-5`), `ollama` (local, `http://localhost:11434`, default `qwen2.5:7b-instruct`; `qwen2.5:3b-instruct` is the documented smaller fallback). With no key or no Ollama the panel says "No summariser is configured".
- **Privacy: what is sent.** Only your search text and up to 10 headlines (number, title, source, date). Never the video, frames, file name, engine verdicts or article text. Anthropic: the text goes to Anthropic; Ollama: it runs on this computer and nothing leaves it. The key is read at call time and is never stored, logged or returned to the browser.
- **What it may say.** Whether the headlines are relevant to the search, with a citation on every sentence. It may not say anything about the video, call anything real or fake, or say an event did or did not happen. Output that fails validation is never shown.
- It is context, not evidence: not part of the forensic record, not in the PDF or JSON export, and it never changes any engine result.


## Full-scene generated-video engine (AIGVDet)

One more engine beside Layer 1 that looks at the whole frame and its motion, served by `fullscene-service` (`sh fullscene-service/setup.sh` once, then `npm run demo` starts it on port 9500). Domain "full-scene visual"; it records its training-data family and weights source, licence and SHA-256 on its card. AIGVDet's weights and code are academic-research-only. Survey, go/no-go for D3, ReStraV and UNITE: `docs/fullscene-engine-survey.md`; sanity run: `docs/fullscene-sanity-2026-11-01.md`. DeMamba, a second detector once served here, was removed from the project by the owner on 6 Nov 2026 (as were Whisper, C2PA and container metadata earlier).

## NVIDIA Synthetic Video Detector (hosted)

An optional engine that runs on NVIDIA's servers instead of this computer. It is for **demonstration only**, under NVIDIA's trial terms: no uploads of faces, no publishing of results, no real-world deployment.

**It is opt-in per upload.** A key on its own sends nothing. It adds a checkbox to the upload screen, "Also analyse with NVIDIA's hosted detector", which starts unticked for every upload.

| State | Upload screen | NVIDIA row | Sent to NVIDIA |
|---|---|---|---|
| No key | No checkbox | INCONCLUSIVE, "needs NVIDIA_API_KEY" | Nothing |
| Key, box not ticked | Checkbox, unticked | INCONCLUSIVE, "Not requested for this upload" | Nothing |
| Key, box ticked | Checkbox, ticked | The engine's result | That video, without its audio |

The first two states are left out of coverage and the engine counts, so the headline does not change. The audit panel records "Sent to NVIDIA: yes, at <time>" or "no".

The notice beside the checkbox comes from `UPLOAD_NOTICE` in `server/src/nvidia-svd.js`.

**How to enable it**

1. Create a key at https://build.nvidia.com/nvidia/synthetic-video-detector.
2. Stop any running stack. A running API does not pick up a new key.
3. In one Terminal window, export the key and start the stack **in that same window**. A key exported in another window is not seen:
   ```bash
   export NVIDIA_API_KEY=...
   npm run demo
   ```
4. Check that the checkbox appears on the upload screen. Never put the key in a file you commit, a log or a screenshot.

**Do not tick the box for:**

- anything showing a person's face, including demo clips `1_real_face.mp4` and `2_deepfake_face.webm`;
- anything with personal or confidential information, or a person who has not agreed;
- anything you do not have the rights to upload;
- real casework, or any video whose result you mean to publish.

Good choices are clips with no people, such as `3_tts_no_face.mp4` or a generated test pattern. Removing the audio deals with voices but not faces.

**Why:** NVIDIA's trial terms let it use uploads to improve its products, including AI models. Its API page asks users not to upload faces or voices of people. Use is limited to internal test and evaluation, and its Evaluation License restricts disclosing test results without NVIDIA's written consent. The card states this too.

**How it works**

- **API:** bidirectional gRPC, not REST. Video is H.264 MP4 only; anything else is re-encoded first, and the card warns that this may reduce accuracy.
- **Verdict:** NVIDIA's documented default threshold of 0.3, plus the margin gate used by the other engines. Probabilities from about 0.24 to 0.44 report INCONCLUSIVE.
- **Limits:** `NVIDIA_SVD_MAX_MB` (100) and `NVIDIA_SVD_MAX_SECONDS` (300) are TraceFrame's own; NVIDIA documents none.
- **Not yet run live:** it has been tested against a local server speaking NVIDIA's published interface, but not against NVIDIA's hosted service.

Findings, sources and terms: `docs/integrate-sentinel-2026-11-03.md`.


## Google Gemini (hosted, opt-in per upload)

With `GEMINI_API_KEY` set, the upload screen shows an unticked box, **Also analyse with Google Gemini (hosted AI)**, with a notice that the video, **with its audio**, is uploaded to Google. Nothing is sent unless it is ticked for that upload (the route accepts only `gemini=true`; `server/test/gemini-opt-in.test.js` proves zero calls unticked). The file is uploaded once (Files API), used for two calls, and deleted from Google when the analysis ends; the audit panel says whether it was sent and deleted. Use a paid key: on the unpaid tier Google may use what is sent to improve its products. Model: `GEMINI_MODEL` (default `gemini-3.1-pro-preview`, Google's current Pro model when this was written; set a newer one if Google retires it). Limits are TraceFrame's own: 300 s (`GEMINI_MAX_SECONDS`), 100 MB (`GEMINI_MAX_MB`), 240 s per call (`GEMINI_TIMEOUT_MS`).

It does three things:

1. **Face-forgery read** (`face.semantic.gemini`, Face domain) and 2. **full-scene read** (`fullscene.semantic.gemini`, FullScene domain). One visual call answers both. They are ordinary engine rows: DETECTED / NOT DETECTED / INCONCLUSIVE, with Gemini's own 0 to 1 rating as a labelled raw score and the platform's margin gate (reads near 0.5 are INCONCLUSIVE). Each observation carries a timestamp. **Gemini is never told any other engine's result** (a model told a score tends to agree with it), and it is told to judge pixels and physics only, not the topic, captions or plausibility. Both rows are one family ("Google Gemini"). A general-purpose model is not a trained forensic detector; the card says so. Like any engine, a DETECTED from them counts its domain in the headline.
3. **What the video shows and says** (`report.semantic`, its own panel; context, not a detection engine, no outcome, never in the headline, coverage or the AI analyst summary). A separate call returns a summary, the setting (with what in the video suggests it), the people (described; **never named from a face**: a name is shown only if it appears on screen or is spoken, and the panel says which), the gist of the speech, the claims made (with timestamps), on-screen text, the type of video, inconsistencies inside the video, and up to three news-search queries. Each checkable claim has a **Published fact checks** button (`POST /api/v1/factcheck`, only the claim text is sent to Google Fact Check), and each query a **Search the news** button that opens its own news window. It is told not to judge authenticity, and `validateSemantic()` rejects an answer that does (or names someone without a source, or breaks the schema); a rejected answer is never shown. It is not part of the reproducible record and says so. The JSON report and the server PDF carry it, labelled.

Every answer is checked in code (`validateForensic`, `validateSemantic` in `server/src/gemini.js`) before anything is shown; the API's JSON schema is a request, not a guarantee. Failures are plain messages (key rejected, API not enabled, model not offered, rate limited, timed out, blocked, unreadable answer). Tests use a local mock of the API (`scripts/test-helpers/mock-gemini.mjs`); **this integration has not yet been run against Google's live API.**

## AI analyst summary

An optional report section, below the engine rows, in which an AI model writes an overall assessment from the engine results. It is labelled AI-generated and ends with "AI-generated from the engine results above; not itself a detector."

- **Output:** likely manipulated, likely authentic, or mixed or unclear, with reasons per engine, disagreements, caveats and a short narrative. There is no numeric confidence.
- **Input:** engine verdicts, raw scores, limitation notes, and training-data families. No video or frames. With a hosted provider, these results leave this computer; the panel says so before you click, and the NVIDIA provider also needs that upload's box ticked.
- **Validation:** text is shown only if it passes the server's checks. Every reason must name an engine in the report, it must mention disagreement and the DeepFakeBench shared family, and it may not claim certainty or give a numeric confidence. The overall value must also be possible given the real outcomes, so text spoken in a video cannot talk the model into a contradicting answer. Otherwise the panel says "The AI analyst summary could not be verified and is not shown".
- **Separate from the evidence:** it does not change any verdict, the headline or coverage. It appears in the client PDF if generated, and not in the server's JSON and PDF, because it is not reproducible.

**How to start it:** off by default (`ANALYST_ENABLED`). The `npm run demo:ai*` commands turn it on along with the headline summary. `ANALYST_AUTO=1` generates it when a report opens.

| Command | Provider | Needs |
|---|---|---|
| `npm run demo:ai` | `stub`: canned text, labelled STUB | nothing |
| `npm run demo:ai:local` | `ollama`: nothing leaves the computer | the local model |
| `npm run demo:ai:claude` | `anthropic` | `export ANTHROPIC_API_KEY=...` |
| `npm run demo:ai:nvidia` | `nvidia`: Nemotron through NVIDIA's chat API | `export NVIDIA_API_KEY=...` |

`demo:ai:nvidia` sends the engine results to NVIDIA only for an upload whose NVIDIA box was ticked; other reports say so instead of offering the button. It leaves the headline summary off, because a headline summary belongs to no upload and so cannot be opted in to.


## Credits

The hosted NVIDIA engine and the idea of a synthesis across all signals come from [HayreBuilds/sentinel](https://github.com/HayreBuilds/sentinel) (MIT). A reference copy with its history is in `integrations/sentinel/`, and `integrations/sentinel/PORT-STATUS.md` lists what was reused and what was left out. See `NOTICE`.
