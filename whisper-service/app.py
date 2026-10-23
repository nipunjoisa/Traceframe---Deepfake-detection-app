"""Speech transcription service for TraceFrame (faster-whisper).

Accepts a video or audio file and returns the detected language, timestamped
segments and the full transcript. This is context understanding, not
deepfake detection: it never returns a DETECTED/NOT_DETECTED outcome.
"""

import os
import tempfile
import threading

import av
import ctranslate2
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from faster_whisper import WhisperModel

MODEL_SIZE = os.getenv("WHISPER_MODEL_SIZE", "base")
# Use CUDA when a GPU is visible, otherwise fall back to CPU.
DEVICE = os.getenv("WHISPER_DEVICE") or ("cuda" if ctranslate2.get_cuda_device_count() > 0 else "cpu")
COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE_TYPE") or ("float16" if DEVICE == "cuda" else "int8")
MAX_UPLOAD_BYTES = int(float(os.getenv("WHISPER_MAX_UPLOAD_MB", "100")) * 1024 * 1024)

app = FastAPI(title="TraceFrame Whisper service")
_model = None
_model_lock = threading.Lock()


def get_model() -> WhisperModel:
    """Loads the model once, on first use."""
    global _model
    with _model_lock:
        if _model is None:
            _model = WhisperModel(MODEL_SIZE, device=DEVICE, compute_type=COMPUTE_TYPE)
    return _model


class NoAudioError(ValueError):
    pass


def transcribe_file(path: str) -> dict:
    with av.open(path) as container:
        if not container.streams.audio:
            raise NoAudioError("Upload has no audio stream")
    segments, info = get_model().transcribe(path)
    segments = [
        {"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text.strip()}
        for s in segments
    ]
    return {
        "model_version": f"faster-whisper-{MODEL_SIZE}",
        "device": DEVICE,
        "language": info.language,
        "language_probability": round(info.language_probability, 3),
        "duration": round(info.duration, 2),
        "segments": segments,
        "text": " ".join(s["text"] for s in segments).strip(),
    }


@app.on_event("startup")
def preload_model():
    # Load in the background so the first request does not pay the load time
    # (and /health answers immediately). Set WHISPER_PRELOAD=0 to disable.
    if os.getenv("WHISPER_PRELOAD", "1") != "0":
        threading.Thread(target=get_model, daemon=True).start()


@app.get("/health")
def health():
    return {
        "status": "ok",
        "model": MODEL_SIZE,
        "device": DEVICE,
        "compute_type": COMPUTE_TYPE,
        "loaded": _model is not None,
    }


@app.post("/transcribe")
async def transcribe(request: Request):
    # Accept either multipart form data (field "file") or a raw request body,
    # which is what the TraceFrame adapter sends.
    if request.headers.get("content-type", "").startswith("multipart/form-data"):
        form = await request.form()
        upload = form.get("file")
        if upload is None:
            raise HTTPException(status_code=400, detail='Missing form field "file"')
        data = await upload.read()
    else:
        data = await request.body()

    if not data:
        raise HTTPException(status_code=400, detail="Empty upload")
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Upload exceeds WHISPER_MAX_UPLOAD_MB")

    with tempfile.NamedTemporaryFile(delete=False) as tmp:
        tmp.write(data)
        path = tmp.name
    try:
        return await run_in_threadpool(transcribe_file, path)
    except NoAudioError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except Exception as error:  # decoding errors, unsupported media, etc.
        raise HTTPException(status_code=422, detail=f"Transcription failed: {error}") from error
    finally:
        os.remove(path)
