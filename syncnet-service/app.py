"""SyncNet audio-visual synchrony service for TraceFrame.

Wraps Joon Son Chung's SyncNet (joonson/syncnet_python, MIT code; the pretrained syncnet_v2.model and S3FD
sfd_face.pth weights are research-use-only, see README) with the reference pipeline: 25 fps conversion, S3FD
face detection, shot detection, face tracking, 224x224 crops with the matching audio, then SyncNet's
audio-to-lip distance profile. The reported offset is the shift in frames (25 fps) at which audio and lips
agree best, and the confidence is SyncNet's own (median distance minus minimum distance).

This service only measures. It reads the audio-visual offset as DETECTED / NOT_DETECTED / INCONCLUSIVE with the
documented thresholds below, UNCALIBRATED, and never produces a combined score. A face that is not speaking gives
low confidence and is INCONCLUSIVE (not applicable), never "desynchronised".
"""

import logging
import math
import os
import shutil
import subprocess
import sys
import tempfile
import threading

import cv2
import numpy as np
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from scipy import signal
from scipy.interpolate import interp1d
from scipy.io import wavfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.getenv("SYNCNET_REPO_DIR", os.path.join(HERE, "third_party", "syncnet_python"))
SYNCNET_WEIGHTS = os.getenv("SYNCNET_WEIGHTS", os.path.join(HERE, "weights", "syncnet_v2.model"))
S3FD_WEIGHTS = os.getenv("SYNCNET_S3FD_WEIGHTS", os.path.join(HERE, "weights", "sfd_face.pth"))

MAX_SECONDS = float(os.getenv("SYNCNET_MAX_SECONDS", "10"))  # analysed window; longer clips use their first seconds
MIN_TRACK = int(os.getenv("SYNCNET_MIN_TRACK", "100"))  # frames (4 s at 25 fps), as in the reference pipeline
MIN_FACE_SIZE = int(os.getenv("SYNCNET_MIN_FACE_SIZE", "100"))  # pixels, as in the reference pipeline
FACEDET_SCALE = float(os.getenv("SYNCNET_FACEDET_SCALE", "0.25"))
MAX_TRACKS = int(os.getenv("SYNCNET_MAX_TRACKS", "3"))
# Faces are detected on every Nth frame and interpolated between (the tracker allows gaps). With S3FD on every frame,
# random 25 s to 15 min stalls of single CPU forward passes (not content dependent; reproduced with 1 thread, with
# mkldnn off, and on MPS) made analyses unpredictable; fewer calls means fewer chances to hit one.
DETECT_STRIDE = int(os.getenv("SYNCNET_DETECT_STRIDE", "5"))
TIME_BUDGET_S = float(os.getenv("SYNCNET_TIME_BUDGET_S", "100"))
VSHIFT = 15  # SyncNet searches +-15 frames (+-600 ms)
MAX_UPLOAD_BYTES = int(float(os.getenv("SYNCNET_MAX_UPLOAD_MB", "100")) * 1024 * 1024)

# Verdict thresholds (frames at 25 fps). See README "How the thresholds were chosen".
SYNC_MAX_OFFSET = int(os.getenv("SYNCNET_SYNC_MAX_OFFSET", "1"))      # |offset| <= 1 (40 ms): in sync
DESYNC_MIN_OFFSET = int(os.getenv("SYNCNET_DESYNC_MIN_OFFSET", "3"))  # |offset| >= 3 (120 ms): out of sync
CONFIDENCE_FLOOR = float(os.getenv("SYNCNET_CONFIDENCE_FLOOR", "3.0"))  # below this the offset is not trusted
MODEL_VERSION = "SyncNet syncnet_v2 (joonson/syncnet_python, Oxford VGG weights; research use only)"

LICENCE_NOTE = (
    "Weights: Oxford VGG SyncNet release, research use only (Creative Commons Attribution, per the Oxford page as "
    "quoted by its mirror); the S3FD face detector has no separate terms stated. Code: MIT."
)

logging.basicConfig(level=logging.WARNING)
cv2.setNumThreads(1)
cv2.ocl.setUseOpenCL(False)

import multiprocessing as mp  # noqa: E402

import worker as worker_module  # noqa: E402

DETECT_TIMEOUT_S = float(os.getenv("SYNCNET_DETECT_TIMEOUT_S", "8"))
SCORE_TIMEOUT_S = float(os.getenv("SYNCNET_SCORE_TIMEOUT_S", "45"))


class Worker:
    """The torch process. A call that does not answer within its timeout kills it; the next call starts a fresh one."""

    def __init__(self):
        self.ctx = mp.get_context("spawn")
        self.proc = None
        self.conn = None
        self.device = "cpu"
        self.restarts = 0

    def start(self):
        parent, child = self.ctx.Pipe()
        self.proc = self.ctx.Process(target=worker_module.serve, args=(child, REPO, SYNCNET_WEIGHTS, S3FD_WEIGHTS, FACEDET_SCALE), daemon=True)
        self.proc.start()
        child.close()
        self.conn = parent
        if not self.conn.poll(120):
            self.kill()
            raise RuntimeError("SyncNet worker did not start")
        kind, self.device = self.conn.recv()

    def kill(self):
        if self.proc is not None and self.proc.is_alive():
            self.proc.kill()
        if self.proc is not None:
            self.proc.join(timeout=5)
        self.proc, self.conn = None, None

    def call(self, job, timeout):
        """Returns the result, or None if the call stalled (the worker is then killed and restarted lazily)."""
        if self.proc is None or not self.proc.is_alive():
            self.start()
        self.conn.send(job)
        if not self.conn.poll(timeout):
            self.restarts += 1
            self.kill()
            return None
        kind, value = self.conn.recv()
        if kind != "ok":
            raise ValueError(value)
        return value


WORKER = Worker()
DEVICE = "cpu"

app = FastAPI(title="TraceFrame SyncNet service")


@app.on_event("startup")
def warm_up():
    WORKER.start()
    global DEVICE
    DEVICE = WORKER.device


_lock = threading.Lock()  # one analysis at a time keeps CPU timing honest


# ---------------------------------------------------------------- verdict (pure)

def decide(offset, confidence, params=None):
    """Maps SyncNet's (offset in frames, confidence) to an outcome. Pure, no model state.

    returns (outcome, reason, margin): margin is the 0..1 distance from the engine's own decision boundary.
    """
    p = params or {}
    sync_max = p.get("sync_max", SYNC_MAX_OFFSET)
    desync_min = p.get("desync_min", DESYNC_MIN_OFFSET)
    floor = p.get("floor", CONFIDENCE_FLOOR)
    if confidence < floor:
        return "INCONCLUSIVE", "low_confidence", 0.0  # a non-speaking face lands here; it is not desync
    size = abs(int(offset))
    if size <= sync_max:
        return "NOT_DETECTED", None, round(min(1.0, (desync_min - 1 - size) / max(1, desync_min - 1)), 3)
    if size >= desync_min:
        return "DETECTED", None, round(min(1.0, (size - (desync_min - 1)) / 4.0), 3)
    return "INCONCLUSIVE", "marginal", 0.0  # between the two bands


# ---------------------------------------------------------------- reference pipeline pieces

def iou(a, b):
    xa, ya, xb, yb = max(a[0], b[0]), max(a[1], b[1]), min(a[2], b[2]), min(a[3], b[3])
    inter = max(0, xb - xa) * max(0, yb - ya)
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / float(union) if union > 0 else 0.0


def track_shot(scenefaces, num_failed_det=25, iou_threshold=0.5):
    """Greedy IoU face tracking within one shot (ported from the reference run_pipeline.py)."""
    tracks = []
    while True:
        track = []
        for framefaces in scenefaces:
            for face in list(framefaces):
                if not track:
                    track.append(face)
                    framefaces.remove(face)
                elif face["frame"] - track[-1]["frame"] <= num_failed_det:
                    if iou(face["bbox"], track[-1]["bbox"]) > iou_threshold:
                        track.append(face)
                        framefaces.remove(face)
                        continue
                else:
                    break
        if not track:
            break
        if len(track) >= 2 and track[-1]["frame"] - track[0]["frame"] > MIN_TRACK:
            frames = np.array([f["frame"] for f in track])
            boxes = np.array([np.array(f["bbox"]) for f in track])
            frame_i = np.arange(frames[0], frames[-1] + 1)
            boxes_i = np.stack([interp1d(frames, boxes[:, k])(frame_i) for k in range(4)], axis=1)
            if max(np.mean(boxes_i[:, 2] - boxes_i[:, 0]), np.mean(boxes_i[:, 3] - boxes_i[:, 1])) > MIN_FACE_SIZE:
                tracks.append({"frame": frame_i, "bbox": boxes_i})
    return tracks


def run(cmd):
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


def has_audio(path):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", path],
        capture_output=True, text=True,
    )
    return bool(out.stdout.strip())


def crop_track(work, frames_dir, track, name):
    """224x224 face crop of a track plus its audio, as an AVI SyncNet can read (reference crop_video)."""
    crop_scale = 0.40
    frame_files = sorted(f for f in os.listdir(frames_dir) if f.endswith(".jpg"))
    dets = {k: [] for k in "xys"}
    for box in track["bbox"]:
        dets["s"].append(max(box[3] - box[1], box[2] - box[0]) / 2)
        dets["y"].append((box[1] + box[3]) / 2)
        dets["x"].append((box[0] + box[2]) / 2)
    for k in dets:
        dets[k] = signal.medfilt(dets[k], kernel_size=13)
    silent = os.path.join(work, f"{name}_v.avi")
    out = cv2.VideoWriter(silent, cv2.VideoWriter_fourcc(*"XVID"), 25, (224, 224))
    for i, frame_no in enumerate(track["frame"]):
        bs = dets["s"][i]
        bsi = int(bs * (1 + 2 * crop_scale))
        image = cv2.imread(os.path.join(frames_dir, frame_files[frame_no]))
        padded = np.pad(image, ((bsi, bsi), (bsi, bsi), (0, 0)), "constant", constant_values=(110, 110))
        my, mx = dets["y"][i] + bsi, dets["x"][i] + bsi
        face = padded[int(my - bs):int(my + bs * (1 + 2 * crop_scale)), int(mx - bs * (1 + crop_scale)):int(mx + bs * (1 + crop_scale))]
        out.write(cv2.resize(face, (224, 224)))
    out.release()
    start, end = track["frame"][0] / 25, (track["frame"][-1] + 1) / 25
    audio = os.path.join(work, f"{name}.wav")
    run(["ffmpeg", "-y", "-loglevel", "error", "-i", os.path.join(work, "audio.wav"), "-ss", f"{start:.3f}", "-to", f"{end:.3f}", audio])
    merged = os.path.join(work, f"{name}.avi")
    run(["ffmpeg", "-y", "-loglevel", "error", "-i", silent, "-i", audio, "-c:v", "copy", "-c:a", "copy", merged])
    return merged


def not_applicable(reason, message, extra=None):
    return {
        "model_version": MODEL_VERSION, "device": WORKER.device, "outcome": "INCONCLUSIVE", "applicability": "NOT_APPLICABLE",
        "applicability_reason": reason, "finding": message, "evidence": [], "limitations_note": LICENCE_NOTE, **(extra or {}),
    }


import time as _time
log = logging.getLogger('syncnet-service')


def analyze(path):
    t0 = _time.time()
    work = tempfile.mkdtemp(prefix="syncnet-")
    try:
        if not has_audio(path):
            return not_applicable("the clip has no audio track", "No audio track, so audio-visual synchrony cannot be measured.")
        avi = os.path.join(work, "video.avi")
        frames_dir = os.path.join(work, "frames")
        os.makedirs(frames_dir)
        try:
            run(["ffmpeg", "-y", "-loglevel", "error", "-t", str(MAX_SECONDS), "-i", path, "-qscale:v", "2", "-async", "1", "-r", "25", avi])
            run(["ffmpeg", "-y", "-loglevel", "error", "-i", avi, "-qscale:v", "2", "-threads", "1", "-f", "image2", os.path.join(frames_dir, "%06d.jpg")])
            run(["ffmpeg", "-y", "-loglevel", "error", "-i", avi, "-ac", "1", "-vn", "-acodec", "pcm_s16le", "-ar", "16000", os.path.join(work, "audio.wav")])
        except subprocess.CalledProcessError as error:
            raise ValueError("The clip could not be decoded for synchrony analysis") from error
        frame_files = sorted(f for f in os.listdir(frames_dir) if f.endswith(".jpg"))
        n_frames = len(frame_files)
        analysed_seconds = round(n_frames / 25, 2)
        if n_frames < MIN_TRACK:
            return not_applicable(f"the clip is too short ({analysed_seconds} s; SyncNet needs a face track of at least {MIN_TRACK / 25:.0f} s)", "Too short for a reliable synchrony measurement.", {"analysed_seconds": analysed_seconds})
        rate, audio = wavfile.read(os.path.join(work, "audio.wav"))
        rms = float(np.sqrt(np.mean((audio.astype(np.float64) / 32768.0) ** 2))) if len(audio) else 0.0
        if rms < 0.001:
            return not_applicable("the audio is silent", "The audio is essentially silent, so there is no speech to synchronise with.", {"analysed_seconds": analysed_seconds})

        faces = []
        stalled = 0
        for idx, name in enumerate(frame_files):
            if idx % DETECT_STRIDE:
                faces.append([])
                continue
            if _time.time() - t0 > TIME_BUDGET_S:
                raise TimeoutError('time budget exceeded during face detection')
            boxes = None
            for _attempt in range(2):  # a stalled call kills the worker; try the frame once more on a fresh one
                boxes = WORKER.call(("detect", os.path.join(frames_dir, name)), DETECT_TIMEOUT_S)
                if boxes is not None:
                    break
            if boxes is None:
                stalled += 1
                if stalled > 6:
                    raise TimeoutError("face detection kept stalling")
                faces.append([])
                continue
            faces.append([{"frame": idx, "bbox": b[:-1], "conf": b[-1]} for b in boxes])
        log.warning('faces detected in %.1fs', _time.time() - t0)
        frames_with_face = sum(1 for f in faces if f)
        if frames_with_face == 0:
            return not_applicable("no face was detected", "No face found, so there is no mouth to compare with the audio.", {"analysed_seconds": analysed_seconds})

        from scenedetect import ContentDetector, SceneManager, open_video  # imported late: only when a face exists
        video = open_video(avi)
        manager = SceneManager()
        manager.add_detector(ContentDetector())
        manager.detect_scenes(video)
        scenes = manager.get_scene_list() or [(video.base_timecode, video.base_timecode + video.duration)]
        tracks = []
        for shot in scenes:
            a, b = shot[0].get_frames(), shot[1].get_frames()
            if b - a >= MIN_TRACK:
                tracks.extend(track_shot([list(f) for f in faces[a:b]]))
        if not tracks:
            return not_applicable(
                f"no face track of at least {MIN_TRACK / 25:.0f} s was found (the face may be too small, intermittent or cut by shot changes)",
                "No stable face track long enough to measure synchrony.", {"analysed_seconds": analysed_seconds, "frames_with_face": frames_with_face},
            )
        log.warning('tracks=%d at %.1fs', len(tracks), _time.time() - t0)
        tracks.sort(key=lambda t: len(t["frame"]), reverse=True)
        results = []
        for i, track in enumerate(tracks[:MAX_TRACKS]):
            if _time.time() - t0 > TIME_BUDGET_S:
                raise TimeoutError('time budget exceeded before SyncNet scoring')
            crop = crop_track(work, frames_dir, track, f"track{i}")
            scored = None
            for _attempt in range(2):
                scored = WORKER.call(("score", crop, os.path.join(work, "pytmp"), f"t{i}"), SCORE_TIMEOUT_S)
                if scored is not None:
                    break
            if scored is None:
                raise TimeoutError("SyncNet scoring stalled")
            offset, conf = scored
            log.warning('track %d evaluated at %.1fs', i, _time.time() - t0)
            results.append({"track": i, "frames": int(len(track["frame"])), "offset": int(offset), "confidence": round(float(conf), 3)})
        main = max(results, key=lambda r: r["confidence"])  # the track that is actually speaking, not a silent bystander
        outcome, reason, margin = decide(main["offset"], main["confidence"])
        evidence = [
            {"metric": "observed AV offset (frames at 25 fps)", "value": main["offset"]},
            {"metric": "observed AV offset (ms)", "value": main["offset"] * 40},
            {"metric": "observed SyncNet confidence", "value": main["confidence"]},
            {"metric": "observed face tracks analysed", "value": len(results)},
            {"metric": "observed seconds analysed", "value": analysed_seconds},
            {"metric": "observed confidence floor", "value": CONFIDENCE_FLOOR},
            {"metric": "observed out-of-sync from (frames)", "value": DESYNC_MIN_OFFSET},
        ] + [{"metric": f"observed track {r['track']} (offset frames, confidence)", "value": f"{r['offset']}, {r['confidence']}"} for r in results]
        base = {
            "model_version": MODEL_VERSION, "device": WORKER.device, "analysed_seconds": analysed_seconds, "tracks": results,
            "offset_frames": main["offset"], "syncnet_confidence": main["confidence"], "margin": margin, "evidence": evidence,
            "limitations_note": LICENCE_NOTE,
        }
        if outcome == "INCONCLUSIVE":
            why = (
                f"SyncNet confidence {main['confidence']:.2f} is below the floor {CONFIDENCE_FLOOR}: the face may not be speaking, or the audio is not speech, so the offset is not trusted."
                if reason == "low_confidence"
                else f"The measured offset ({main['offset']} frames) lies between the in-sync band (up to {SYNC_MAX_OFFSET}) and the out-of-sync band (from {DESYNC_MIN_OFFSET})."
            )
            applicability = "NOT_APPLICABLE" if reason == "low_confidence" else "APPLICABLE"
            return {**base, "outcome": "INCONCLUSIVE", "applicability": applicability, "applicability_reason": "no reliable speech-to-lips signal" if reason == "low_confidence" else None, "inconclusive_reason": "marginal" if reason == "marginal" else None, "finding": why}
        finding = (
            f"Audio and lips are offset by {main['offset']} frames ({main['offset'] * 40} ms) with SyncNet confidence {main['confidence']:.2f}."
            if outcome == "DETECTED"
            else f"Audio and lips agree within {abs(main['offset'])} frame(s) ({abs(main['offset']) * 40} ms) with SyncNet confidence {main['confidence']:.2f}."
        )
        return {**base, "outcome": outcome, "applicability": "APPLICABLE", "applicability_reason": None, "finding": finding}
    finally:
        shutil.rmtree(work, ignore_errors=True)


@app.get("/health")
def health():
    return {"status": "ok", "model": MODEL_VERSION, "device": WORKER.device, "worker_restarts": WORKER.restarts, "licence": LICENCE_NOTE,
            "thresholds": {"sync_max_offset": SYNC_MAX_OFFSET, "desync_min_offset": DESYNC_MIN_OFFSET, "confidence_floor": CONFIDENCE_FLOOR}}


@app.post("/score")
async def score(request: Request):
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
        raise HTTPException(status_code=413, detail="Upload exceeds SYNCNET_MAX_UPLOAD_MB")
    with tempfile.NamedTemporaryFile(delete=False, suffix=".bin") as tmp:
        tmp.write(data)
        path = tmp.name

    def locked():
        if not _lock.acquire(timeout=5):
            raise RuntimeError('SyncNet is busy with another analysis')
        try:
            return analyze(path)
        finally:
            _lock.release()

    try:
        return await run_in_threadpool(locked)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except TimeoutError as error:
        raise HTTPException(status_code=504, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    finally:
        os.remove(path)
