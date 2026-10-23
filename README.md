# TraceFrame MERN

This is the MERN conversion of the supplied TraceFrame forensic prototype.

## Stack

- React + Vite client
- Express/Node API
- MongoDB via Mongoose for analysis jobs and results
- FFprobe for media metadata
- Optional external model adapters through the same environment variables as the original

## Run locally

Install Node.js 20+, MongoDB, and FFmpeg/FFprobe. Then:

```bash
cp .env.example .env
npm install
npm run dev
```

The client is at http://localhost:5173 and the API is at http://localhost:8000.

### Speech transcription (optional)

`whisper-service/` is a small Python service (FastAPI + faster-whisper) that transcribes the uploaded video's audio. Set it up once as described in [whisper-service/README.md](whisper-service/README.md), then run `npm run whisper` alongside `npm run dev`. `WHISPER_API_URL` in `.env` points the API at it. Its transcript appears under Context as informational evidence, not as a detection; if the service is not running, the Whisper finding is INCONCLUSIVE with the connection error.

### Synthetic-speech detection (optional)

`aasist-service/` wraps the official AASIST model and its pretrained ASVspoof2019 LA weights. Run `aasist-service/setup.sh` once, then `npm run aasist`; `AASIST_API_URL` in `.env` points the API at it. Its findings are always UNCALIBRATED, carry the note that the model is validated only on ASVspoof2019 LA, and are INCONCLUSIVE for clips shorter than ~4 s. See [aasist-service/README.md](aasist-service/README.md) for observed false positives on real-world speech.

For the backend and MongoDB only, run `docker compose up --build`. The Vite client can still be run locally with `npm run dev --workspace client`.

The application intentionally does not produce a fused authenticity verdict. Every adapter result passes through `server/src/normalize.js`, which emits the design doc's section 7 EngineFinding shape. Calibration is decided by the wrapper, not the model: an engine is CALIBRATED only if it is listed in `CALIBRATION_REGISTRY` (`server/src/registry.js`, empty for now). Uncalibrated engines still report their own DETECTED/NOT_DETECTED outcome, labelled UNCALIBRATED with a caution, and their score is shown only as a raw model score. Failures, timeouts, unavailable engines, out-of-range input and low-confidence reads (below `ENGINE_MIN_CONFIDENCE`, default 0.6) are INCONCLUSIVE.

Run the tests with `npm test`. Uploads are saved under `server/uploads`; apply a retention policy before production deployment.
