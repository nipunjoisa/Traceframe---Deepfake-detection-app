"""Sanity run (NOT tuning, NOT an accuracy benchmark) of the full-scene engines on local labelled clips (CoCoVideo videos are not on this machine: see docs/fullscene-sanity-2026-11-01.md).

Reads the clips in place (never copies, shares or commits them), posts each to the AIGVDet, DeMamba and Layer 1 services
and writes one JSON line per clip. Selection is fixed and label-blind: every second file by index, 50 real + 50 fake.
usage: python3 scripts/fullscene-sanity.py OUT.jsonl [CLIP_DIR]
"""
import json
import os
import sys
import time
import urllib.request

OUT = sys.argv[1]
DIR = sys.argv[2] if len(sys.argv) > 2 else "/Users/nipunjoisa/dfd-data/scratch/p38_infer_test/genvidbench"
MIN_MARGIN = 0.2  # the platform's ENGINE_MIN_MARGIN for uncalibrated engines


def post(url, path, timeout=200):
    req = urllib.request.Request(url, data=open(path, "rb").read(), headers={"Content-Type": "application/octet-stream"})
    t = time.time()
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r), round(time.time() - t, 2)


def platform_outcome(outcome, margin):
    return "INCONCLUSIVE(marginal)" if outcome in ("DETECTED", "NOT_DETECTED") and margin is not None and margin < MIN_MARGIN else outcome


files = sorted(f for f in os.listdir(DIR) if f.endswith(".mp4"))
picked = []
for label in ("real", "fake"):
    picked += [f for f in [x for x in files if x.endswith(f"_{label}.mp4")][::2]][:50]
done = set()
if os.path.exists(OUT):
    done = {json.loads(l)["file"] for l in open(OUT)}
with open(OUT, "a") as out:
    for f in picked:
        if f in done:
            continue
        path = os.path.join(DIR, f)
        row = {"file": f, "label": "real" if f.endswith("_real.mp4") else "fake"}
        for engine in ("aigvdet", "demamba"):
            try:
                d, secs = post(f"http://127.0.0.1:9500/score/{engine}", path)
                row[engine] = {"raw": d.get("outcome"), "platform": platform_outcome(d.get("outcome"), d.get("margin")), "score": d.get("score"), "margin": d.get("margin"), "reason": d.get("inconclusive_reason"), "seconds": secs}
            except Exception as e:  # noqa: BLE001
                row[engine] = {"raw": "ERROR", "platform": "ERROR", "error": str(e)[:100]}
        try:
            d, secs = post("http://127.0.0.1:9300/analyse", path)
            r = d["results"][0]
            fake = r.get("decision") == "fake"
            margin = min(1.0, abs(r["logit"] - r["threshold_logit"]) / 4.0)
            row["layer1"] = {"raw": "DETECTED" if fake else "NOT_DETECTED", "platform": platform_outcome("DETECTED" if fake else "NOT_DETECTED", margin), "margin": round(margin, 3), "seconds": secs}
        except Exception as e:  # noqa: BLE001
            row["layer1"] = {"raw": "ERROR", "platform": "ERROR", "error": str(e)[:100]}
        out.write(json.dumps(row) + "\n")
        out.flush()
