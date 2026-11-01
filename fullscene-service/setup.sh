#!/bin/sh
# Clones AIGVDet at a pinned commit, fetches the DeMamba evaluation script (hash-pinned), downloads the weights and
# checks every SHA-256 against weights.sha256, and creates .venv. Read README.md first: licences and provenance.
# Weights are never committed. AIGVDet's official weights live on Google Drive (folder and RAFT file ids below).
set -e
cd "$(dirname "$0")"
[ -d third_party/AIGVDet ] || git clone https://github.com/multimediaFor/AIGVDet.git third_party/AIGVDet
git -C third_party/AIGVDet checkout -q 5e0d5dd7c5ecf96040608676a2965502ffed2555
PYTHON="${PYTHON:-python3.11}"
[ -d .venv ] || "$PYTHON" -m venv .venv
.venv/bin/pip install -r requirements.txt gdown
mkdir -p weights/aigvdet weights/demamba third_party/demamba
HF=https://huggingface.co/Ahsanz/DeMamba-GenVideo100K/resolve/main
[ -f third_party/demamba/eval_demamba_standalone.py ] || curl -L -o third_party/demamba/eval_demamba_standalone.py $HF/eval_demamba_standalone.py
[ -f weights/demamba/best_acc.pth ] || curl -L -o weights/demamba/best_acc.pth $HF/best_acc.pth
if [ ! -f weights/aigvdet/original.pth ]; then
  .venv/bin/gdown --folder "https://drive.google.com/drive/folders/18JO_YxOEqwJYfbVvy308XjoV-N6fE4yP" -O weights/aigvdet_gdrive
  mv weights/aigvdet_gdrive/original.pth weights/aigvdet_gdrive/optical.pth weights/aigvdet/ || true
fi
[ -f weights/aigvdet/raft-things.pth ] || .venv/bin/gdown "https://drive.google.com/uc?id=1MqDajR89k-xLV0HIrmJ0k-n8ZpG6_suM" -O weights/aigvdet/raft-things.pth
# Every file must match its pinned SHA-256 (the demamba script lives in third_party, the rest in weights/).
while read -r digest rel; do
  case "$rel" in *.py) f="third_party/$rel" ;; *) f="weights/$rel" ;; esac
  actual=$(shasum -a 256 "$f" | cut -d' ' -f1)
  [ "$actual" = "$digest" ] && echo "OK   $rel" || { echo "FAIL $rel (got $actual)"; exit 1; }
done < weights.sha256
