#!/bin/sh
# Clones syncnet_python, downloads and checksums the weights (Hugging Face mirror nawta/syncnet of the Oxford files),
# and creates .venv. The weights are research-use only: read README.md first.
set -e
cd "$(dirname "$0")"
[ -d third_party/syncnet_python ] || git clone https://github.com/joonson/syncnet_python.git third_party/syncnet_python
git -C third_party/syncnet_python checkout -q 907c0b5
mkdir -p weights
B=https://huggingface.co/nawta/syncnet/resolve/main
for f in syncnet_v2.model sfd_face.pth; do [ -f weights/$f ] || curl -L -o weights/$f $B/$f; done
shasum -a 256 -c <<SUMS
961e8696f888fce4f3f3a6c3d5b3267cf5b343100b238e79b2659bff2c605442  weights/syncnet_v2.model
d54a87c2b7543b64729c9a25eafd188da15fd3f6e02f0ecec76ae1b30d86c491  weights/sfd_face.pth
SUMS
PYTHON="${PYTHON:-python3.11}"
[ -d .venv ] || "$PYTHON" -m venv .venv
.venv/bin/pip install -r requirements.txt
