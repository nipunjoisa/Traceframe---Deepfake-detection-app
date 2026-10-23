"""AASIST synthetic-speech (spoofing) scoring service for TraceFrame.

Wraps the official clovaai/aasist model and its pretrained ASVspoof2019 LA
weights. Audio is extracted from the upload with FFmpeg as 16 kHz mono and
scored with the repo's own evaluation protocol. Scores are raw, uncalibrated
model outputs; the model is validated only on ASVspoof2019 LA.
"""

import json
import os
import subprocess
import sys
import tempfile

import numpy as np
import torch
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool

HERE = os.path.dirname(os.path.abspath(__file__))
AASIST_DIR = os.getenv("AASIST_REPO_DIR", os.path.join(HERE, "third_party", "aasist"))
VARIANT = os.getenv("AASIST_VARIANT", "AASIST")  # or "AASIST-L"
MAX_UPLOAD_BYTES = int(float(os.getenv("AASIST_MAX_UPLOAD_MB", "100")) * 1024 * 1024)
MAX_WINDOWS = int(os.getenv("AASIST_MAX_WINDOWS", "10"))

sys.path.insert(0, AASIST_DIR)
from models.AASIST import Model  # noqa: E402  (official model code)

with open(os.path.join(AASIST_DIR, "config", f"{VARIANT}.conf")) as f:
    CONFIG = json.load(f)

SAMPLE_RATE = 16000
NB_SAMP = CONFIG["model_config"]["nb_samp"]  # 64600 samples, about 4.04 s
MIN_DURATION_S = NB_SAMP / SAMPLE_RATE
MIN_RMS = 1e-3  # below this the audio is essentially silent
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
WEIGHTS = os.path.join(AASIST_DIR, "models", "weights", f"{VARIANT}.pth")
MODEL_VERSION = f"{VARIANT} (clovaai/aasist, ASVspoof2019 LA pretrained weights)"

model = Model(CONFIG["model_config"]).to(DEVICE)
model.load_state_dict(torch.load(WEIGHTS, map_location=DEVICE, weights_only=True))
model.eval()

app = FastAPI(title="TraceFrame AASIST service")


class NoAudioError(ValueError):
    pass


def extract_audio(path: str) -> np.ndarray:
    """Decodes the first audio stream to 16 kHz mono float32 with FFmpeg."""
    command = [
        "ffmpeg", "-nostdin", "-v", "error", "-i", path,
        "-vn", "-ac", "1", "-ar", str(SAMPLE_RATE), "-f", "f32le", "pipe:1",
    ]
    result = subprocess.run(command, capture_output=True, check=False)
    audio = np.frombuffer(result.stdout, dtype=np.float32)
    if result.returncode != 0 or audio.size == 0:
        raise NoAudioError("Upload has no decodable audio stream")
    return audio


def pad(x: np.ndarray, max_len: int = NB_SAMP) -> np.ndarray:
    """Same as data_utils.pad in the official repo: truncate or tile-repeat."""
    if x.shape[0] >= max_len:
        return x[:max_len]
    num_repeats = int(max_len / x.shape[0]) + 1
    return np.tile(x, num_repeats)[:max_len]


@torch.no_grad()
def score_window(window: np.ndarray) -> dict:
    batch = torch.from_numpy(np.ascontiguousarray(window, dtype=np.float32)).unsqueeze(0).to(DEVICE)
    _, out = model(batch)
    spoof_logit, bonafide_logit = out[0].tolist()  # class 1 = bona fide in the official repo
    spoof_probability = torch.softmax(out[0], dim=0)[0].item()
    return {
        "bonafide_logit": round(bonafide_logit, 4),
        "spoof_logit": round(spoof_logit, 4),
        "spoof_probability": round(spoof_probability, 4),
    }


def analyze(path: str) -> dict:
    audio = extract_audio(path)
    duration_s = audio.shape[0] / SAMPLE_RATE
    rms = float(np.sqrt(np.mean(np.square(audio))))

    # Official evaluation protocol: score the first NB_SAMP samples.
    primary = score_window(pad(audio))
    # Extra non-overlapping windows are reported as evidence only.
    windows = [
        {
            "start_s": round(start / SAMPLE_RATE, 2),
            "end_s": round((start + NB_SAMP) / SAMPLE_RATE, 2),
            **score_window(audio[start:start + NB_SAMP]),
        }
        for start in range(0, audio.shape[0] - NB_SAMP + 1, NB_SAMP)[:MAX_WINDOWS]
    ]

    reasons = []
    if duration_s < MIN_DURATION_S:
        reasons.append(f"clip is {duration_s:.2f} s, shorter than the model's {MIN_DURATION_S:.2f} s input window")
    if rms < MIN_RMS:
        reasons.append("audio is essentially silent")

    detected = primary["spoof_logit"] > primary["bonafide_logit"]
    return {
        "model_version": MODEL_VERSION,
        "device": DEVICE,
        # Argmax of the two-class output, as the model was trained.
        "outcome": "DETECTED" if detected else "NOT_DETECTED",
        # Softmax of uncalibrated logits: the model's confidence in its own decision.
        "confidence": round(max(primary["spoof_probability"], 1 - primary["spoof_probability"]), 4),
        "score": primary["bonafide_logit"],  # official CM score: higher = more bona fide
        "applicability": "OUT_OF_VALIDATED_RANGE" if reasons else "APPLICABLE",
        "applicability_reason": "; ".join(reasons) or None,
        "finding": (
            "Synthetic-speech signal present (spoof class scored higher)."
            if detected
            else "No synthetic-speech signal found (bona fide class scored higher)."
        ),
        "duration_s": round(duration_s, 2),
        "evidence": [
            {"metric": "bonafide_logit", "value": primary["bonafide_logit"]},
            {"metric": "spoof_logit", "value": primary["spoof_logit"]},
            {"metric": "spoof_probability_softmax_uncalibrated", "value": primary["spoof_probability"]},
            {"metric": "duration_s", "value": round(duration_s, 2)},
            {"metric": "rms", "value": round(rms, 5)},
            *[
                {
                    "metric": "window_spoof_probability_uncalibrated",
                    "start_s": w["start_s"],
                    "end_s": w["end_s"],
                    "value": w["spoof_probability"],
                }
                for w in windows[:4]
            ],
        ],
        "windows": windows,
    }


@app.get("/health")
def health():
    return {"status": "ok", "model": MODEL_VERSION, "device": DEVICE, "input_seconds": round(MIN_DURATION_S, 2)}


@app.post("/score")
async def score(request: Request):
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
        raise HTTPException(status_code=413, detail="Upload exceeds AASIST_MAX_UPLOAD_MB")

    with tempfile.NamedTemporaryFile(delete=False) as tmp:
        tmp.write(data)
        path = tmp.name
    try:
        return await run_in_threadpool(analyze, path)
    except NoAudioError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    finally:
        os.remove(path)
