# Whisper service

Speech transcription for TraceFrame, using [faster-whisper](https://github.com/SYSTRAN/faster-whisper) behind FastAPI. It is context understanding, not deepfake detection: it returns a transcript, never a DETECTED/NOT_DETECTED outcome.

## Run

Requires Python 3.10+ (tested with 3.11). The model is downloaded from Hugging Face on first start (~150 MB for `base`).

```bash
cd whisper-service
python3.11 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/uvicorn app:app --host 127.0.0.1 --port 9000
```

Then point the API at it in `server/.env` and restart the API:

```
WHISPER_API_URL=http://127.0.0.1:9000/transcribe
```

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `WHISPER_MODEL_SIZE` | `base` | `tiny`, `base`, `small`, `medium`, `large-v3`, … |
| `WHISPER_DEVICE` | `cuda` if a GPU is visible, else `cpu` | Force a device |
| `WHISPER_COMPUTE_TYPE` | `float16` on CUDA, `int8` on CPU | CTranslate2 compute type |
| `WHISPER_MAX_UPLOAD_MB` | `100` | Reject larger uploads |
| `WHISPER_PRELOAD` | `1` | Load the model at startup (`0` to load on first request) |

## API

- `GET /health` → `{status, model, device, compute_type, loaded}`
- `POST /transcribe` with the file as the raw request body (what the TraceFrame adapter sends) or as multipart field `file`:

```json
{
  "model_version": "faster-whisper-base",
  "device": "cpu",
  "language": "en",
  "language_probability": 0.993,
  "duration": 5.85,
  "segments": [{ "start": 0.0, "end": 5.76, "text": "Flood waters reached the city center…" }],
  "text": "Flood waters reached the city center…"
}
```

A file with no audio stream returns `422`. On a laptop CPU, `base` transcribes a short clip in under a second once loaded; long videos can exceed the API's `ENGINE_TIMEOUT_MS`, in which case the finding is INCONCLUSIVE.
