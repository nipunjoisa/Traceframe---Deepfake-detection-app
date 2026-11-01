"""Full-scene generated-video detector service for TraceFrame (AIGVDet and DeMamba).

Two SEPARATE engines behind one process: /score/aigvdet and /score/demamba. They look at the whole frame and its
motion, not at a face crop, and are never combined. Each runs in a killable torch worker with its own time budget;
a stall or error is INCONCLUSIVE, never a crash and never NOT_DETECTED. Verdicts use each model's own default
decision threshold (see THRESHOLD_SOURCE) and nothing is tuned on any clip.
"""
import hashlib
import multiprocessing as mp
import os
import tempfile
import threading

from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool

import worker as worker_module

HERE = os.path.dirname(os.path.abspath(__file__))
AIGVDET_REPO = os.getenv("AIGVDET_REPO_DIR", os.path.join(HERE, "third_party", "AIGVDet"))
AIGVDET_WEIGHTS = os.getenv("AIGVDET_WEIGHTS_DIR", os.path.join(HERE, "weights", "aigvdet"))
DEMAMBA_DIR = os.getenv("DEMAMBA_DIR", os.path.join(HERE, "third_party", "demamba"))
DEMAMBA_CKPT = os.getenv("DEMAMBA_CKPT", os.path.join(HERE, "weights", "demamba", "best_acc.pth"))

# SHA-256 of every file that is loaded (checked at startup; setup.sh checks them too). A mismatch means "do not load".
PINNED = {
    "aigvdet/original.pth": os.getenv("PIN_AIGVDET_ORIGINAL", ""),
    "aigvdet/optical.pth": os.getenv("PIN_AIGVDET_OPTICAL", ""),
    "aigvdet/raft-things.pth": os.getenv("PIN_AIGVDET_RAFT", ""),
    "demamba/best_acc.pth": os.getenv("PIN_DEMAMBA", ""),
    "demamba/eval_demamba_standalone.py": os.getenv("PIN_DEMAMBA_SCRIPT", ""),
}
PIN_FILE = os.path.join(HERE, "weights.sha256")

MIN_SIDE = int(os.getenv("FULLSCENE_MIN_SIDE", "224"))        # shorter side of the video, pixels
MIN_FRAMES = int(os.getenv("FULLSCENE_MIN_FRAMES", "10"))     # frames in the clip
MAX_SIDE = int(os.getenv("AIGVDET_MAX_SIDE", "960"))          # frames larger than this are shrunk before optical flow
AIGVDET_PAIRS = int(os.getenv("AIGVDET_PAIRS", "8"))          # adjacent-frame pairs scored, spread over the clip
BUDGET_S = float(os.getenv("FULLSCENE_BUDGET_S", "80"))       # per clip, below the 90 s ceiling
MAX_UPLOAD_BYTES = int(float(os.getenv("FULLSCENE_MAX_UPLOAD_MB", "100")) * 1024 * 1024)

# The authors' default decision rule for each model. NOT tuned on any demo or sample clip.
AIGVDET_THRESHOLD = float(os.getenv("AIGVDET_THRESHOLD", "0.5"))
DEMAMBA_THRESHOLD = float(os.getenv("DEMAMBA_THRESHOLD", "0.5"))
THRESHOLD_SOURCE = {
    "aigvdet": "AIGVDet code default: demo.py and test.py `-t 0.5` on 0.5*RGB + 0.5*flow (the paper evaluates at 0.1; the lower value was not used).",
    "demamba": "Sigmoid 0.5 on the single logit, as in the checkpoint uploader's standalone evaluation script (no official checkpoint or threshold exists).",
}
FAMILY = {"aigvdet": "aigvdet-moonvalley", "demamba": "genvideo-100k"}
VERSION = {
    "aigvdet": "AIGVDet (multimediaFor/AIGVDet, commit 5e0d5dd; ResNet-50 RGB + RAFT optical-flow branches)",
    "demamba": "DeMamba X-CLIP+Mamba, THIRD-PARTY fine-tune (Ahsanz/DeMamba-GenVideo100K best_acc.pth), not the authors' release",
}

import cv2  # noqa: E402

cv2.setNumThreads(1)


def file_sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_pins():
    pins = {}
    if os.path.exists(PIN_FILE):
        for line in open(PIN_FILE):
            digest, _, rel = line.strip().partition("  ")
            if digest and rel:
                pins[rel] = digest
    return {k: (v or pins.get(k, "")) for k, v in PINNED.items()}


def verify_files():
    """Returns {relative path: sha256}; raises if a pinned digest differs."""
    pins, shas = load_pins(), {}
    paths = {
        "aigvdet/original.pth": os.path.join(AIGVDET_WEIGHTS, "original.pth"),
        "aigvdet/optical.pth": os.path.join(AIGVDET_WEIGHTS, "optical.pth"),
        "aigvdet/raft-things.pth": os.path.join(AIGVDET_WEIGHTS, "raft-things.pth"),
        "demamba/best_acc.pth": DEMAMBA_CKPT,
        "demamba/eval_demamba_standalone.py": os.path.join(DEMAMBA_DIR, "eval_demamba_standalone.py"),
    }
    for rel, path in paths.items():
        if not os.path.exists(path):
            continue
        shas[rel] = file_sha(path)
        if pins.get(rel) and pins[rel] != shas[rel]:
            raise RuntimeError(f"{rel}: SHA-256 {shas[rel][:12]}… does not match the pinned {pins[rel][:12]}…; refusing to load")
    return shas


class Worker:
    """The torch process. A call that does not answer within its budget kills it; the next call starts a fresh one."""

    def __init__(self):
        self.ctx = mp.get_context("spawn")
        self.proc = self.conn = None
        self.device = "cpu"
        self.restarts = 0

    def start(self):
        parent, child = self.ctx.Pipe()
        cfg = dict(aigvdet_repo=AIGVDET_REPO, aigvdet_weights=AIGVDET_WEIGHTS, demamba_dir=DEMAMBA_DIR, demamba_ckpt=DEMAMBA_CKPT)
        self.proc = self.ctx.Process(target=worker_module.serve, args=(child, cfg), daemon=True)
        self.proc.start()
        child.close()
        self.conn = parent
        if not self.conn.poll(120):
            self.kill()
            raise RuntimeError("full-scene worker did not start")
        _, self.device = self.conn.recv()

    def kill(self):
        if self.proc is not None and self.proc.is_alive():
            self.proc.kill()
        if self.proc is not None:
            self.proc.join(timeout=5)
        self.proc = self.conn = None

    def call(self, job, timeout):
        """Returns ('ok', value), ('error', text) or ('timeout', None)."""
        if self.proc is None or not self.proc.is_alive():
            self.start()
        self.conn.send(job)
        if not self.conn.poll(timeout):
            self.restarts += 1
            self.kill()
            return "timeout", None
        return self.conn.recv()


WORKER = Worker()
_lock = threading.Lock()  # one clip at a time keeps timing honest
SHAS = {}
app = FastAPI(title="TraceFrame full-scene detector service")


@app.on_event("startup")
def startup():
    SHAS.update(verify_files())
    WORKER.start()


# ------------------------------------------------------------------ verdict (pure)

def decide(prob, threshold):
    """Maps a fake probability to (outcome, margin). margin = 2|p - 0.5| for a 0.5 boundary, else the distance to the
    engine's own boundary scaled to 0..1 (same idea as the other uncalibrated engines)."""
    outcome = "DETECTED" if prob >= threshold else "NOT_DETECTED"
    span = max(threshold, 1 - threshold)
    return outcome, round(min(1.0, abs(prob - threshold) / span), 4)


def not_applicable(engine, reason, **extra):
    return {
        "model_version": VERSION[engine], "family": FAMILY[engine], "outcome": "INCONCLUSIVE", "applicability": "NOT_APPLICABLE",
        "applicability_reason": reason, "inconclusive_reason": "not_applicable", "calibrated": False,
        "finding": f"Not applicable: {reason}.", "evidence": [{"metric": k, "value": v} for k, v in extra.items()],
    }


def inconclusive(engine, reason, text):
    return {
        "model_version": VERSION[engine], "family": FAMILY[engine], "outcome": "INCONCLUSIVE", "inconclusive_reason": reason,
        "calibrated": False, "finding": text, "evidence": [],
    }


MODEL_HASH = {
    "aigvdet": lambda: SHAS.get("aigvdet/original.pth", "")[:16] + "+" + SHAS.get("aigvdet/optical.pth", "")[:16] + "+" + SHAS.get("aigvdet/raft-things.pth", "")[:16],
    "demamba": lambda: SHAS.get("demamba/best_acc.pth", ""),
}


def common(engine, out):
    return {
        "model_version": VERSION[engine], "family": FAMILY[engine], "device": WORKER.device, "calibrated": False,
        "threshold": AIGVDET_THRESHOLD if engine == "aigvdet" else DEMAMBA_THRESHOLD, "threshold_source": THRESHOLD_SOURCE[engine],
        "applicability": "APPLICABLE", "worker_seconds": out.get("worker_seconds"), "model_hash": MODEL_HASH[engine](),
    }


def analyze(path, engine):
    with _lock:
        status, info = WORKER.call({"op": "probe", "path": path}, 20)
        if status != "ok" or not info:
            return not_applicable(engine, "no usable video stream could be read from this file")
        short = min(info["width"], info["height"])
        if info["frames"] < MIN_FRAMES:
            return not_applicable(engine, f"the clip has {info['frames']} frames; at least {MIN_FRAMES} are needed", frames=info["frames"])
        if short < MIN_SIDE:
            return not_applicable(engine, f"the video is {info['width']}x{info['height']}; the shorter side must be at least {MIN_SIDE} px", width=info["width"], height=info["height"])
        job = {"op": "score", "engine": engine, "path": path, "budget_s": BUDGET_S, "pairs": AIGVDET_PAIRS, "max_side": MAX_SIDE}
        status, out = WORKER.call(job, BUDGET_S + 8)
    if status == "timeout":
        return inconclusive(engine, "timeout", f"This engine did not finish within its {int(BUDGET_S)} s budget; no verdict.")
    if status == "error":
        return inconclusive(engine, "error", "This engine failed on this clip; no verdict.")
    base = common(engine, out)
    if engine == "aigvdet":
        if out["rgb_prob"] is None or out["pairs_scored"] < 3:
            return not_applicable(engine, "too few adjacent frame pairs could be decoded", pairs_scored=out["pairs_scored"])
        prob = 0.5 * out["rgb_prob"] + 0.5 * out["flow_prob"]  # the authors' own two-branch rule (one model, two views)
        outcome, margin = decide(prob, AIGVDET_THRESHOLD)
        evidence = [
            {"metric": "rgb_branch_mean_fake_probability_uncalibrated", "value": round(out["rgb_prob"], 4)},
            {"metric": "optical_flow_branch_mean_fake_probability_uncalibrated", "value": round(out["flow_prob"], 4)},
            {"metric": "frame_pairs_scored", "value": out["pairs_scored"]},
            {"metric": "frames_downscaled_above_px", "value": MAX_SIDE},
        ]
        what = "RGB and optical-flow branches"
    else:
        if out["prob"] is None:
            return not_applicable(engine, f"only {out['frames_sampled']} frames could be sampled; 8 are needed", frames_sampled=out["frames_sampled"])
        prob = out["prob"]
        outcome, margin = decide(prob, DEMAMBA_THRESHOLD)
        evidence = [{"metric": "fake_probability_uncalibrated", "value": round(prob, 4)}, {"metric": "frames_sampled", "value": out["frames_sampled"]}]
        what = "X-CLIP + Mamba clip score"
    detected = outcome == "DETECTED"
    return {
        **base, "outcome": outcome, "score": round(prob, 4), "confidence": round(max(prob, 1 - prob), 4), "margin": margin,
        "finding": (f"Generated-video signal present ({what} above the engine's default threshold {base['threshold']})."
                    if detected else f"No generated-video signal found ({what} below the engine's default threshold {base['threshold']})."),
        "evidence": evidence,
    }


@app.get("/health")
def health():
    ok = WORKER.proc is not None and WORKER.proc.is_alive()
    return {
        "status": "ok" if ok else "worker_down", "model": "AIGVDet + DeMamba (third-party checkpoint)", "device": WORKER.device,
        "detectors": {k: VERSION[k] for k in VERSION},
        "engines": {k: {"version": VERSION[k], "family": FAMILY[k]} for k in VERSION},
        "weights_sha256": SHAS, "restarts": WORKER.restarts,
    }


async def read_upload(request: Request) -> bytes:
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
        raise HTTPException(status_code=413, detail="Upload exceeds FULLSCENE_MAX_UPLOAD_MB")
    return data


async def run_score(request: Request, engine: str):
    data = await read_upload(request)
    with tempfile.NamedTemporaryFile(delete=False, suffix=".mp4") as tmp:
        tmp.write(data)
        path = tmp.name
    try:
        return await run_in_threadpool(analyze, path, engine)
    finally:
        os.remove(path)


@app.post("/score/aigvdet")
async def score_aigvdet(request: Request):
    return await run_score(request, "aigvdet")


@app.post("/score/demamba")
async def score_demamba(request: Request):
    return await run_score(request, "demamba")
