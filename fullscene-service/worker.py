"""Torch worker for the full-scene detectors. Runs in its own process so the service can kill it on a stall.

Two detectors, scored independently (nothing here combines them):
  aigvdet  AIGVDet (Bai et al., PRCV 2024): ResNet-50 on RGB frames and ResNet-50 on RAFT optical-flow images.
           The authors' own score is 0.5 * RGB-branch mean + 0.5 * flow-branch mean; both branch means are returned.
  demamba  DeMamba (X-CLIP + Mamba head), THIRD-PARTY checkpoint trained on GenVideo-100K.
Checkpoints are loaded with torch.load(weights_only=True) only, so a pickle payload cannot execute.
"""
import hashlib
import math
import os
import sys
import time
from argparse import Namespace

import cv2
import numpy as np
import torch


def pick_device():
    if os.getenv("FULLSCENE_DEVICE"):
        return os.environ["FULLSCENE_DEVICE"]
    return "mps" if torch.backends.mps.is_available() else "cpu"


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load_state(path):
    state = torch.load(path, map_location="cpu", weights_only=True)
    if isinstance(state, dict) and "model" in state:
        state = state["model"]
    if isinstance(state, dict) and "model_state_dict" in state:
        state = state["model_state_dict"]
    return {(k[7:] if k.startswith("module.") else k): v for k, v in state.items()}


# ------------------------------------------------------------------------------------------------ video reading

def read_frames(path, wanted, max_side=None):
    """Decodes sequentially and returns {index: RGB uint8 frame} for the wanted indices, plus (fps, total)."""
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        return {}, 0.0, 0
    fps = cap.get(cv2.CAP_PROP_FPS) or 0.0
    out, i, last = {}, 0, max(wanted) if wanted else -1
    while i <= last:
        ok, frame = cap.read()
        if not ok:
            break
        if i in wanted:
            if max_side and max(frame.shape[:2]) > max_side:
                s = max_side / max(frame.shape[:2])
                frame = cv2.resize(frame, (round(frame.shape[1] * s), round(frame.shape[0] * s)), interpolation=cv2.INTER_AREA)
            out[i] = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        i += 1
    cap.release()
    return out, fps, i


def probe_video(path):
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        return None
    info = dict(frames=int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0), fps=cap.get(cv2.CAP_PROP_FPS) or 0.0,
                width=int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0), height=int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0))
    cap.release()
    return info


# ------------------------------------------------------------------------------------------------ AIGVDet

class AIGVDet:
    def __init__(self, repo, weights_dir, device):
        sys.path.insert(0, repo)
        sys.path.insert(0, os.path.join(repo, "core"))
        from networks.resnet import resnet50  # noqa: E402
        from raft import RAFT  # noqa: E402
        from utils import flow_viz  # noqa: E402
        from utils.utils import InputPadder  # noqa: E402

        self.flow_viz, self.InputPadder, self.device = flow_viz, InputPadder, device
        self.raft = RAFT(Namespace(small=False, mixed_precision=False, alternate_corr=False))
        self.raft.load_state_dict(load_state(os.path.join(weights_dir, "raft-things.pth")))
        self.rgb, self.flow = resnet50(num_classes=1), resnet50(num_classes=1)
        self.rgb.load_state_dict(load_state(os.path.join(weights_dir, "original.pth")))
        self.flow.load_state_dict(load_state(os.path.join(weights_dir, "optical.pth")))
        for m in (self.raft, self.rgb, self.flow):
            m.to(device).eval()
        self.mean = torch.tensor([0.485, 0.456, 0.406]).view(1, 3, 1, 1)
        self.std = torch.tensor([0.229, 0.224, 0.225]).view(1, 3, 1, 1)

    def _crop448(self, img):
        # torchvision CenterCrop((448, 448)): zero padding if the image is smaller
        h, w = img.shape[:2]
        if h < 448 or w < 448:
            padded = np.zeros((max(h, 448), max(w, 448), 3), np.uint8)
            padded[(padded.shape[0] - h) // 2:(padded.shape[0] - h) // 2 + h, (padded.shape[1] - w) // 2:(padded.shape[1] - w) // 2 + w] = img
            img, h, w = padded, padded.shape[0], padded.shape[1]
        top, left = int(round((h - 448) / 2.0)), int(round((w - 448) / 2.0))
        return img[top:top + 448, left:left + 448]

    def _prob(self, net, img_rgb):
        x = torch.from_numpy(self._crop448(img_rgb).copy()).permute(2, 0, 1).float().div(255.0)[None]
        x = ((x - self.mean) / self.std).to(self.device)
        with torch.no_grad():
            return float(net(x).sigmoid().item())

    def score(self, path, pairs, max_side, deadline):
        info = probe_video(path)
        total = info["frames"] if info and info["frames"] > 0 else 0
        starts = sorted(set(np.linspace(0, max(0, total - 2), pairs).round().astype(int).tolist())) if total else []
        wanted = set(starts) | {s + 1 for s in starts}
        frames, fps, decoded = read_frames(path, wanted, max_side)
        rgb_p, flow_p, done = [], [], 0
        for s in starts:
            if s not in frames or s + 1 not in frames:
                continue
            if time.monotonic() > deadline:
                break
            a = torch.from_numpy(frames[s].copy()).permute(2, 0, 1).float()[None].to(self.device)
            b = torch.from_numpy(frames[s + 1].copy()).permute(2, 0, 1).float()[None].to(self.device)
            padder = self.InputPadder(a.shape)
            a, b = padder.pad(a, b)
            with torch.no_grad():
                _, flow_up = self.raft(a, b, iters=20, test_mode=True)
            flo = padder.unpad(flow_up)[0].permute(1, 2, 0).cpu().numpy()
            # The reference demo saves the flow picture with cv2.imwrite and reads it back with PIL, which swaps R and B.
            flow_img = np.ascontiguousarray(self.flow_viz.flow_to_image(flo)[:, :, ::-1])
            rgb_p.append(self._prob(self.rgb, frames[s]))
            flow_p.append(self._prob(self.flow, flow_img))
            done += 1
        return dict(rgb_prob=float(np.mean(rgb_p)) if rgb_p else None, flow_prob=float(np.mean(flow_p)) if flow_p else None,
                    pairs_scored=done, pairs_requested=len(starts), fps=fps, frames_decoded=decoded,
                    rgb_pair_probs=[round(p, 4) for p in rgb_p], flow_pair_probs=[round(p, 4) for p in flow_p])


# ------------------------------------------------------------------------------------------------ DeMamba

class DeMamba:
    def __init__(self, script_dir, checkpoint, device):
        sys.path.insert(0, script_dir)
        import eval_demamba_standalone as dm  # noqa: E402  (pinned by sha256 in app.py before it is imported)

        self.dm, self.device = dm, device
        self.model = dm.XCLIP_DeMamba()
        self.epoch = dm.load_checkpoint(self.model, checkpoint)
        self.model.to(device).eval()

    def score(self, path, deadline):
        frames = self.dm.sample_frames(path)
        if len(frames) < self.dm.NUM_FRAMES:
            return dict(prob=None, frames_sampled=len(frames))
        clips = self.dm.make_clips(frames, 1)
        x = torch.from_numpy(clips).float().to(self.device)
        with torch.no_grad():
            logit = self.model(x).float().view(-1)
        return dict(prob=float(torch.sigmoid(logit).mean().item()), frames_sampled=len(frames), checkpoint_epoch=self.epoch)


def serve(conn, cfg):
    cv2.setNumThreads(1)
    device = pick_device()
    models = {}

    def get(engine):
        if engine not in models:
            if engine == "aigvdet":
                models[engine] = AIGVDet(cfg["aigvdet_repo"], cfg["aigvdet_weights"], device)
            else:
                models[engine] = DeMamba(cfg["demamba_dir"], cfg["demamba_ckpt"], device)
        return models[engine]

    conn.send(("ready", device))
    while True:
        try:
            job = conn.recv()
        except EOFError:
            return
        try:
            t0 = time.monotonic()
            if job["op"] == "probe":
                conn.send(("ok", probe_video(job["path"])))
                continue
            model = get(job["engine"])
            if job["engine"] == "aigvdet":
                out = model.score(job["path"], job["pairs"], job["max_side"], t0 + job["budget_s"])
            else:
                out = model.score(job["path"], t0 + job["budget_s"])
            out["worker_seconds"] = round(time.monotonic() - t0, 2)
            conn.send(("ok", out))
        except Exception as error:  # noqa: BLE001
            conn.send(("error", f"{type(error).__name__}: {error}"[:300]))
