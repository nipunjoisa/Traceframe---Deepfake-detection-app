#!/bin/sh
# Clones AIGVDet at a pinned commit, fetches the DeMamba evaluation script, downloads every weight file from Hugging Face
# and checks each SHA-256 against weights.sha256 (a mismatch stops the script with a plain message). Creates .venv.
# Read README.md first: licences and provenance. Weights are never committed.
#
# Sources (all Hugging Face, so the download does not depend on Google Drive quotas):
#   AIGVDet   huggingface.co/OrkaZeta/AIGVDet  (a mirror of the official Google Drive release). optical.pth and
#             raft-things.pth were byte-compared with the official Drive files (identical SHA-256). original.pth could only
#             be cross-checked against this mirror, NOT against the official Drive release (its Drive download stalled).
#   DeMamba   huggingface.co/Ahsanz/DeMamba-GenVideo100K  (THIRD-PARTY fine-tune, off by default in TraceFrame)
set -e
cd "$(dirname "$0")"
[ -d third_party/AIGVDet ] || git clone https://github.com/multimediaFor/AIGVDet.git third_party/AIGVDet
git -C third_party/AIGVDet checkout -q 5e0d5dd7c5ecf96040608676a2965502ffed2555
PYTHON="${PYTHON:-python3.11}"
[ -d .venv ] || "$PYTHON" -m venv .venv
.venv/bin/pip install -r requirements.txt
mkdir -p weights/aigvdet weights/demamba third_party/demamba
AIG=https://huggingface.co/OrkaZeta/AIGVDet/resolve/main
DM=https://huggingface.co/Ahsanz/DeMamba-GenVideo100K/resolve/main
get() { [ -f "$2" ] || curl -L -C - --retry 5 --fail -o "$2" "$1"; }
get $AIG/checkpoints/original.pth weights/aigvdet/original.pth
get $AIG/checkpoints/optical.pth weights/aigvdet/optical.pth
get $AIG/raft_model/raft-things.pth weights/aigvdet/raft-things.pth
get $DM/eval_demamba_standalone.py third_party/demamba/eval_demamba_standalone.py
get $DM/best_acc.pth weights/demamba/best_acc.pth
sh verify-weights.sh . || { echo "setup stopped: fix the files listed above (delete them and rerun) before starting the service."; exit 1; }
echo "fullscene-service is ready: npm run fullscene"
