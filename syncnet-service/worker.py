"""Torch worker for the SyncNet service, run in its own process.

Single CPU forward passes were seen to stall for 25 s to 15 min at random (not content dependent). The parent
therefore never runs torch itself: it sends each job here with a short timeout and, on a stall, kills this process
and starts a new one. Jobs: ("detect", jpg_path) -> face boxes; ("score", crop_avi, tmp_dir, ref) -> (offset, conf).
"""
import os
import sys
from types import SimpleNamespace


def serve(conn, repo, syncnet_weights, s3fd_weights, facedet_scale):
    import cv2
    import torch

    torch.set_flush_denormal(True)
    cv2.setNumThreads(1)
    cv2.ocl.setUseOpenCL(False)
    sys.path.insert(0, repo)
    os.chdir(repo)
    import detectors.s3fd as s3fd_module
    from detectors import S3FD
    from SyncNetInstance import SyncNetInstance

    s3fd_module.PATH_WEIGHT = s3fd_weights
    device = "cuda" if torch.cuda.is_available() else "cpu"
    detector = S3FD(device=device)
    syncnet = SyncNetInstance(device=device)
    syncnet.loadParameters(syncnet_weights)
    conn.send(("ready", device))
    while True:
        job = conn.recv()
        if job is None:
            return
        try:
            if job[0] == "detect":
                image = cv2.cvtColor(cv2.imread(job[1]), cv2.COLOR_BGR2RGB)
                boxes = detector.detect_faces(image, conf_th=0.9, scales=[facedet_scale])
                conn.send(("ok", [[float(v) for v in b] for b in boxes]))
            elif job[0] == "score":
                _, crop, tmp_dir, ref = job
                opt = SimpleNamespace(tmp_dir=tmp_dir, reference=ref, batch_size=20, vshift=15)
                os.makedirs(tmp_dir, exist_ok=True)
                offset, conf, _ = syncnet.evaluate(opt, videofile=crop)
                conn.send(("ok", (int(offset), float(conf))))
            else:
                conn.send(("error", "unknown job"))
        except Exception as error:  # report, keep serving
            conn.send(("error", f"{type(error).__name__}: {str(error)[:200]}"))
