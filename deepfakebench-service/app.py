"""DeepfakeBench face-forgery scoring service for TraceFrame.

Wraps the official SCLBD/DeepfakeBench Xception detector and its published
pretrained weights (trained on FaceForensics++ c23). Frames are sampled evenly
from the video, faces are detected and aligned with DeepfakeBench's own dlib
preprocessing, and each aligned face is scored by the model. Scores are raw,
uncalibrated model outputs; the model is validated only on FaceForensics++.
"""

import importlib.util
import os
import sys
import tempfile

import cv2
import dlib
import numpy as np
import torch
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.getenv("DFB_REPO_DIR", os.path.join(HERE, "third_party", "DeepfakeBench"))
WEIGHTS = os.getenv("DFB_WEIGHTS", os.path.join(HERE, "weights", "xception_best.pth"))
LANDMARKS = os.getenv("DFB_LANDMARKS", os.path.join(HERE, "weights", "shape_predictor_81_face_landmarks.dat"))
NUM_FRAMES = int(os.getenv("DFB_NUM_FRAMES", "32"))  # DeepfakeBench test config uses 32 frames per video
MIN_FACE_FRAMES = int(os.getenv("DFB_MIN_FACE_FRAMES", "4"))
MAX_UPLOAD_BYTES = int(float(os.getenv("DFB_MAX_UPLOAD_MB", "100")) * 1024 * 1024)
RESOLUTION = 256  # xception.yaml: resolution
MODEL_VERSION = "DeepfakeBench Xception (SCLBD/DeepfakeBench v1.0.1 xception_best.pth, FF++ c23)"


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# Official code: the Xception backbone and the dlib face alignment.
sys.path.insert(0, os.path.join(REPO, "training"))
xception = load_module("dfb_xception", os.path.join(REPO, "training", "networks", "xception.py"))
preprocess = load_module("dfb_preprocess", os.path.join(REPO, "preprocessing", "preprocess.py"))

DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
model = xception.Xception({"mode": "original", "num_classes": 2, "inc": 3, "dropout": False})
state = torch.load(WEIGHTS, map_location="cpu", weights_only=True)
# The checkpoint holds the whole detector; its parameters are all under "backbone.".
model.load_state_dict({k.removeprefix("backbone."): v for k, v in state.items() if k.startswith("backbone.")}, strict=True)
model.to(DEVICE).eval()

face_detector = dlib.get_frontal_face_detector()
face_predictor = dlib.shape_predictor(LANDMARKS)

app = FastAPI(title="TraceFrame DeepfakeBench service")


def sample_frames(path: str):
    """Evenly samples NUM_FRAMES frames across the video (BGR arrays)."""
    capture = cv2.VideoCapture(path)
    total = int(capture.get(cv2.CAP_PROP_FRAME_COUNT))
    fps = capture.get(cv2.CAP_PROP_FPS) or 0
    if total <= 0:
        capture.release()
        raise ValueError("Could not read any video frames")
    indices = np.linspace(0, total - 1, min(NUM_FRAMES, total)).astype(int)
    frames = []
    for index in indices:
        capture.set(cv2.CAP_PROP_POS_FRAMES, int(index))
        ok, frame = capture.read()
        if ok:
            frames.append((int(index), frame))
    capture.release()
    return frames, fps


def to_tensor(face_bgr: np.ndarray) -> torch.Tensor:
    """Same as DeepfakeBench's test loader: RGB, resize, /255, normalize mean=std=0.5."""
    rgb = cv2.cvtColor(face_bgr, cv2.COLOR_BGR2RGB)
    rgb = cv2.resize(rgb, (RESOLUTION, RESOLUTION))
    tensor = torch.from_numpy(rgb).permute(2, 0, 1).float() / 255.0
    return (tensor - 0.5) / 0.5


@torch.no_grad()
def analyze(path: str) -> dict:
    frames, fps = sample_frames(path)
    faces, scored = [], []
    for index, frame in frames:
        cropped, _, _ = preprocess.extract_aligned_face_dlib(face_detector, face_predictor, frame, res=RESOLUTION)
        if cropped is not None:
            faces.append(to_tensor(cropped))
            scored.append(index)

    result = {
        "model_version": MODEL_VERSION,
        "device": DEVICE,
        "frames_sampled": len(frames),
        "frames_with_face": len(faces),
    }
    if len(faces) < MIN_FACE_FRAMES:
        return {
            **result,
            "outcome": "INCONCLUSIVE",
            "applicability": "OUT_OF_VALIDATED_RANGE",
            "applicability_reason": f"a face was found in only {len(faces)} of {len(frames)} sampled frames",
            "finding": "Not enough frames with a detectable face to score.",
            "evidence": [
                {"metric": "frames_sampled", "value": len(frames)},
                {"metric": "frames_with_face", "value": len(faces)},
            ],
        }

    logits = torch.cat([model.classifier(model.features(batch.to(DEVICE))) for batch in torch.stack(faces).split(8)])
    fake_probs = torch.softmax(logits, dim=1)[:, 1].cpu().numpy()  # class 1 = fake in DeepfakeBench
    mean = float(fake_probs.mean())  # video-level score: mean of frame scores, as DeepfakeBench's video AUC
    detected = mean > 0.5
    return {
        **result,
        "outcome": "DETECTED" if detected else "NOT_DETECTED",
        "confidence": round(max(mean, 1 - mean), 4),
        "score": round(mean, 4),
        "applicability": "APPLICABLE",
        "applicability_reason": None,
        "finding": (
            "Face-manipulation signal present (mean fake probability above 0.5)."
            if detected
            else "No face-manipulation signal found (mean fake probability at or below 0.5)."
        ),
        "evidence": [
            {"metric": "frames_sampled", "value": len(frames)},
            {"metric": "frames_with_face", "value": len(faces)},
            {"metric": "mean_fake_probability_uncalibrated", "value": round(mean, 4)},
            {"metric": "min_frame_fake_probability", "value": round(float(fake_probs.min()), 4)},
            {"metric": "max_frame_fake_probability", "value": round(float(fake_probs.max()), 4)},
            {"metric": "frames_above_0_5", "value": int((fake_probs > 0.5).sum())},
        ],
        "frames": [
            {"frame": index, "time_s": round(index / fps, 2) if fps else None, "fake_probability": round(float(p), 4)}
            for index, p in zip(scored, fake_probs)
        ],
    }


@app.get("/health")
def health():
    return {"status": "ok", "model": MODEL_VERSION, "device": DEVICE, "frames": NUM_FRAMES}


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
        raise HTTPException(status_code=413, detail="Upload exceeds DFB_MAX_UPLOAD_MB")

    with tempfile.NamedTemporaryFile(delete=False) as tmp:
        tmp.write(data)
        path = tmp.name
    try:
        return await run_in_threadpool(analyze, path)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    finally:
        os.remove(path)
