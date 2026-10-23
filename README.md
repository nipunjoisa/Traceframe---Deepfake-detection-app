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

The application intentionally does not produce a fused authenticity verdict. Model adapters must return `calibrated: true` before their DETECTED/NOT DETECTED result is accepted. Uploads are saved under `server/uploads`; apply a retention policy before production deployment.
