"""DeepfakeBench face-forgery scoring service for TraceFrame.

Wraps official SCLBD/DeepfakeBench detectors (Xception, EfficientNet-B4, UCF, SPSL) and their
published pretrained weights (trained on FaceForensics++ c23). Each detector is scored and
reported on its own (/score/<name>); nothing is averaged or voted. Frames are sampled evenly
from the video, faces are detected and aligned with DeepfakeBench's own dlib
preprocessing, and each aligned face is scored by the model. Scores are raw,
uncalibrated model outputs; the model is validated only on FaceForensics++.
"""

import hashlib
import importlib
import importlib.util
import os
import sys
import tempfile
import threading
import types
from collections import OrderedDict

import cv2
import dlib
import numpy as np
import torch
import yaml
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
PRETRAINED = os.getenv("DFB_PRETRAINED_DIR", os.path.join(HERE, "weights", "pretrained"))


class Detector:
    """One DeepfakeBench detector. `score(batch)` returns P(fake) per face (class 1 = fake)."""

    def __init__(self, name, label, version, score):
        self.name, self.label, self.version, self._score = name, label, version, score

    @torch.no_grad()
    def score(self, batch):
        return self._score(batch)


def load_xception():
    model = xception.Xception({"mode": "original", "num_classes": 2, "inc": 3, "dropout": False})
    state = torch.load(WEIGHTS, map_location="cpu", weights_only=True)
    # The checkpoint holds the whole detector; its parameters are all under "backbone.".
    model.load_state_dict({k.removeprefix("backbone."): v for k, v in state.items() if k.startswith("backbone.")}, strict=True)
    model.to(DEVICE).eval()
    return Detector(
        "xception", "Xception", "DeepfakeBench Xception (SCLBD/DeepfakeBench v1.0.1 xception_best.pth, FF++ c23)",
        lambda batch: torch.softmax(model.classifier(model.features(batch.to(DEVICE))), dim=1)[:, 1],
    )


def official_module(name):
    """Imports an official detector module without the package __init__ (it pulls in every video model)."""
    if "detectors" not in sys.modules:
        from metrics.registry import DETECTOR  # official registry

        package = types.ModuleType("detectors")
        package.__path__ = [os.path.join(REPO, "training", "detectors")]
        package.DETECTOR = DETECTOR
        sys.modules["detectors"] = package
    return importlib.import_module(f"detectors.{name}")


def load_official(name, config_name, checkpoint, label, paper):
    """Builds an official DeepfakeBench detector from its yaml config and strict-loads its released checkpoint."""
    official_module(f"{config_name}_detector")
    from metrics.registry import DETECTOR

    with open(os.path.join(REPO, "training", "config", "detector", f"{config_name}.yaml")) as f:
        config = yaml.safe_load(f)
    # The ImageNet backbone is part of the released recipe; the fine-tuned checkpoint overrides it.
    config["pretrained"] = os.path.join(PRETRAINED, os.path.basename(config["pretrained"]))
    cwd = os.getcwd()
    os.chdir(REPO)  # official code resolves some paths relative to the repo root
    try:
        model = DETECTOR[config["model_name"]](config)
    finally:
        os.chdir(cwd)
    state = torch.load(os.path.join(HERE, "weights", checkpoint), map_location="cpu", weights_only=True)
    model.load_state_dict({k.removeprefix("module."): v for k, v in state.items()}, strict=True)
    model.to(DEVICE).eval()
    if name == "ucf":
        # UCF's inference path scores the shared-forgery head only; its forward() needs labels and keeps state.
        def score(batch):
            features = model.features({"image": batch.to(DEVICE)})
            _, f_share = model.classifier(features["forgery"])
            out_sha, _ = model.head_sha(f_share)
            return torch.softmax(out_sha, dim=1)[:, 1]
    else:
        def score(batch):
            return model({"image": batch.to(DEVICE)}, inference=True)["prob"]
    return Detector(name, label, f"DeepfakeBench {label} ({paper}; SCLBD/DeepfakeBench v1.0.1 {checkpoint}, FF++ c23)", score)


LOADERS = {
    "xception": load_xception,
    "efficientnetb4": lambda: load_official("efficientnetb4", "efficientnetb4", "effnb4_best.pth", "EfficientNet-B4", "Tan and Le 2019"),
    "ucf": lambda: load_official("ucf", "ucf", "ucf_best.pth", "UCF", "Yan et al. 2023, uncovering common features"),
    "spsl": lambda: load_official("spsl", "spsl", "spsl_best.pth", "SPSL", "Liu et al. 2021, spatial-phase shallow learning"),
}
DETECTORS = {}
for _name in [n.strip() for n in os.getenv("DFB_DETECTORS", "xception,efficientnetb4,ucf,spsl").split(",") if n.strip()]:
    try:
        DETECTORS[_name] = LOADERS[_name]()
    except Exception as error:  # a detector whose weights are missing is simply not served
        print(f"[dfb] detector {_name} not loaded: {type(error).__name__}: {error}", file=sys.stderr)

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


# dlib, OpenCV and torch are not safe to drive from several threads at once (a native heap-corruption crash inside
# dlib was seen with four detector requests in flight). All analysis runs one request at a time; TraceFrame's
# four detector engines therefore queue here, and the face cache makes the 2nd to 4th cheap.
_infer_lock = threading.Lock()
_face_cache = OrderedDict()  # sha256 -> (frames, faces, scored, fps); faces are shared by all detectors
_face_cache_lock = threading.Lock()
_key_locks = {}


def extract_faces(path: str, key: str):
    """Sampled frames and aligned faces for a video, computed once per upload and shared across detectors."""
    with _face_cache_lock:
        if key in _face_cache:
            _face_cache.move_to_end(key)
            return _face_cache[key]
        lock = _key_locks.setdefault(key, threading.Lock())
    with lock:
        with _face_cache_lock:
            if key in _face_cache:
                return _face_cache[key]
        frames, fps = sample_frames(path)
        faces, scored = [], []
        for index, frame in frames:
            cropped, _, _ = preprocess.extract_aligned_face_dlib(face_detector, face_predictor, frame, res=RESOLUTION)
            if cropped is not None:
                faces.append(to_tensor(cropped))
                scored.append(index)
        entry = (len(frames), faces, scored, fps)
        with _face_cache_lock:
            _face_cache[key] = entry
            while len(_face_cache) > 4:
                _face_cache.popitem(last=False)
            _key_locks.pop(key, None)
        return entry


def analyze(path: str, key: str, detector: Detector) -> dict:
    with _infer_lock:
        return _analyze_locked(path, key, detector)


def _analyze_locked(path: str, key: str, detector: Detector) -> dict:
    n_frames, faces, scored, fps = extract_faces(path, key)

    result = {
        "model_version": detector.version,
        "detector": detector.name,
        "device": DEVICE,
        "frames_sampled": n_frames,
        "frames_with_face": len(faces),
    }
    if len(faces) < MIN_FACE_FRAMES:
        return {
            **result,
            "outcome": "INCONCLUSIVE",
            "applicability": "NOT_APPLICABLE",
            "applicability_reason": f"a face was found in only {len(faces)} of {n_frames} sampled frames",
            "finding": "Not enough frames with a detectable face to score.",
            "evidence": [
                {"metric": "frames_sampled", "value": n_frames},
                {"metric": "frames_with_face", "value": len(faces)},
            ],
        }

    fake_probs = torch.cat([detector.score(batch) for batch in torch.stack(faces).split(8)]).cpu().numpy()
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
            {"metric": "frames_sampled", "value": n_frames},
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
    first = next(iter(DETECTORS.values()), None)
    return {
        "status": "ok" if DETECTORS else "no_detectors",
        "model": first.version if first else None,
        "device": DEVICE,
        "frames": NUM_FRAMES,
        "detectors": {name: d.version for name, d in DETECTORS.items()},
    }


async def read_upload(request: Request) -> bytes:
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
    return data


async def run_score(request: Request, name: str):
    detector = DETECTORS.get(name)
    if detector is None:
        raise HTTPException(status_code=404, detail=f"Detector {name!r} is not loaded")
    data = await read_upload(request)
    key = hashlib.sha256(data).hexdigest()
    with tempfile.NamedTemporaryFile(delete=False) as tmp:
        tmp.write(data)
        path = tmp.name
    try:
        return await run_in_threadpool(analyze, path, key, detector)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    finally:
        os.remove(path)


@app.post("/score")
async def score(request: Request):
    # Backwards compatible: the original Xception engine.
    return await run_score(request, "xception")


@app.post("/score/{name}")
async def score_named(name: str, request: Request):
    return await run_score(request, name)
