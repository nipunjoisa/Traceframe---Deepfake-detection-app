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

For the backend and MongoDB only, run `docker compose up --build`. The Vite client can still be run locally with `npm run dev --workspace client`.

The application intentionally does not produce a fused authenticity verdict. Every adapter result passes through `server/src/normalize.js`, which emits the design doc's section 7 EngineFinding shape. Calibration is decided by the wrapper, not the model: an engine is CALIBRATED only if it is listed in `CALIBRATION_REGISTRY` (`server/src/registry.js`, empty for now). Uncalibrated engines still report their own DETECTED/NOT_DETECTED outcome, labelled UNCALIBRATED with a caution, and their score is shown only as a raw model score. Failures, timeouts, unavailable engines, out-of-range input and low-confidence reads (below `ENGINE_MIN_CONFIDENCE`, default 0.6) are INCONCLUSIVE.

Run the tests with `npm test`. Uploads are saved under `server/uploads`; apply a retention policy before production deployment.
