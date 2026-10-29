"""Layer 1 HTTP service: keeps the frozen Layer 1 checkpoint warm and answers /analyse.

Runs INSIDE the dfd-v2 venv (it imports `dfd`); nothing from Layer 1 is installed into TraceFrame
and nothing is written to dfd-v2 or the data root. Standard library HTTP only, because the dfd-v2
venv has no FastAPI and it must not be modified.

  ~/.venvs/dfd-v2/bin/python services/layer1/service.py        (or: npm run layer1)

  GET  /health   -> {ready, model_version, checkpoint_sha256, ffmpeg, libx264, torch, open_clip, ...}
  POST /analyse  -> the layer1.infer/2 document. Body is either the video bytes
                    (Content-Type: application/octet-stream, as the other engines receive them)
                    or JSON {"video_path": "/absolute/path.mp4"}.

The service refuses to start if the checkpoint's SHA-256 is not the frozen layer1_v1 hash.
"""
from __future__ import annotations

import hashlib
import json
import os
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

FROZEN_SHA256 = "5b561418cebbc4940febddc1bc2c7786564049b5a04b2be78a1d8bbe617d50c8"
DEFAULT_CHECKPOINT = "/Users/nipunjoisa/dfd-data/frozen/layer1_v1/best.pt"
HOST = os.environ.get("LAYER1_HOST", "127.0.0.1")
PORT = int(os.environ.get("LAYER1_PORT", "9300"))
MAX_BODY = int(os.environ.get("MAX_UPLOAD_MB", "100")) * 1024 * 1024 + 1024 * 1024

# Never download weights or touch the network at inference time.
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("DFD_DATA_ROOT", "/Users/nipunjoisa/dfd-data")


def log(msg: str) -> None:
    print(f"[layer1 {time.strftime('%H:%M:%S')}] {msg}", file=sys.stderr, flush=True)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


class State:
    """Loaded once at startup; `lock` serialises inference (one video at a time on the GPU)."""

    def __init__(self) -> None:
        self.checkpoint = Path(os.environ.get("LAYER1_CHECKPOINT", DEFAULT_CHECKPOINT))
        if not self.checkpoint.is_file():
            raise SystemExit(f"layer1: checkpoint not found: {self.checkpoint}")
        self.checkpoint_sha256 = sha256_file(self.checkpoint)
        if self.checkpoint_sha256 != FROZEN_SHA256:
            raise SystemExit(
                f"layer1: REFUSING TO START. Checkpoint SHA-256 {self.checkpoint_sha256} does not match the frozen "
                f"layer1_v1 hash {FROZEN_SHA256}."
            )
        from dfd.infer.predict import Predictor
        from dfd.utils.provenance import provenance

        self.predictor = Predictor(str(self.checkpoint), os.environ.get("LAYER1_DEVICE", "auto"), "r2")
        if not self.predictor.calibrated:
            raise SystemExit("layer1: sidecar missing or uncalibrated; refusing to serve uncalibrated output.")
        self.provenance = provenance()
        self.lock = threading.Lock()
        self.started = time.time()
        self.served = 0

    def health(self) -> dict:
        p = self.provenance
        return {
            "ready": True,
            "model": self.predictor.model_version,
            "model_version": self.predictor.model_version,
            "checkpoint_sha256": self.checkpoint_sha256,
            "checkpoint_sha256_matches_frozen": self.checkpoint_sha256 == FROZEN_SHA256,
            "sidecar_sha256": self.predictor.sidecar_sha256,
            "calibrated": self.predictor.calibrated,
            "device": str(self.predictor.device),
            "recipe": self.predictor.recipe,
            "ffmpeg": p.get("ffmpeg"),
            "libavcodec": p.get("libavcodec"),
            "libx264": p.get("libx264"),
            "torch": p.get("torch"),
            "open_clip": p.get("open_clip"),
            "av": p.get("av"),
            "uptime_s": round(time.time() - self.started, 1),
            "served": self.served,
        }

    def analyse(self, path: Path) -> dict:
        from dfd.infer.schema import validate_document

        with self.lock:
            result = self.predictor.predict_video(path)
            doc = self.predictor.document([result])
            validate_document(doc)  # raises on a schema violation; the caller maps that to HTTP 500
            self.served += 1
        return doc


STATE: State | None = None


class Handler(BaseHTTPRequestHandler):
    server_version = "layer1-service"

    def log_message(self, fmt, *args):  # quieter, and never logs request bodies
        log(fmt % args)

    def _json(self, code: int, body: dict) -> None:
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            self._json(200, STATE.health())
        else:
            self._json(404, {"detail": "not found"})

    def do_POST(self):
        if self.path != "/analyse":
            return self._json(404, {"detail": "not found"})
        tmp = None
        try:
            length = int(self.headers.get("Content-Length") or 0)
            ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            if ctype == "application/json":
                payload = json.loads(self.rfile.read(min(length, 1 << 20)) or b"{}")
                path = Path(str(payload.get("video_path", "")))
                if not path.is_absolute() or not path.is_file():
                    return self._json(400, {"detail": "video_path must be an absolute path to an existing file"})
            else:
                if length <= 0 or length > MAX_BODY:
                    return self._json(400, {"detail": "missing or oversized video body"})
                fd, tmp = tempfile.mkstemp(prefix="layer1-", suffix=".bin")
                with os.fdopen(fd, "wb") as out:
                    remaining = length
                    while remaining > 0:
                        block = self.rfile.read(min(1 << 20, remaining))
                        if not block:
                            break
                        out.write(block)
                        remaining -= len(block)
                path = Path(tmp)
            self._json(200, STATE.analyse(path))
        except json.JSONDecodeError:
            self._json(400, {"detail": "invalid JSON body"})
        except Exception as e:  # noqa: BLE001 - schema rejection or unexpected failure
            log(f"analyse failed: {type(e).__name__}: {str(e)[:300]}")
            self._json(500, {"detail": f"{type(e).__name__}: {str(e)[:300]}"})
        finally:
            if tmp:
                try:
                    os.unlink(tmp)
                except OSError:
                    pass


def main() -> None:
    global STATE
    log(f"loading frozen layer1_v1 checkpoint (SHA-256 verified before load)...")
    STATE = State()
    log(f"ready: {STATE.predictor.model_version} on {STATE.predictor.device}; listening on http://{HOST}:{PORT}")
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
