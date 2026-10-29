# Layer 1 service (frozen `layer1_v1`)

Keeps the frozen Layer 1 checkpoint warm and serves it to the TraceFrame API. It runs **inside the dfd-v2 venv**
(`~/.venvs/dfd-v2`) and imports `dfd`; nothing from Layer 1 is installed into this repo, and nothing is written to
`~/projects/dfd-v2` or `~/dfd-data`. It uses only the Python standard library for HTTP (the dfd-v2 venv has no FastAPI).

```bash
npm run layer1          # http://127.0.0.1:9300  (port 9100 belongs to AASIST)
curl -s localhost:9300/health
curl -s -X POST -H 'Content-Type: application/octet-stream' --data-binary @clip.mp4 localhost:9300/analyse
curl -s -X POST -H 'Content-Type: application/json' -d '{"video_path":"/abs/clip.mp4"}' localhost:9300/analyse
```

It refuses to start unless the checkpoint's SHA-256 is
`5b561418cebbc4940febddc1bc2c7786564049b5a04b2be78a1d8bbe617d50c8`. Environment: `LAYER1_CHECKPOINT`, `LAYER1_PORT`,
`LAYER1_DEVICE`. The node adapter (`server/src/layer1.js`) falls back to a one-shot `python -m dfd.infer` when the service is down.
