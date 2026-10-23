#!/bin/sh
# Fetches the official AASIST code and pretrained weights at a pinned commit
# and installs the Python dependencies into .venv.
set -e
cd "$(dirname "$0")"
COMMIT=a04c9863f63d44471dde8a6abcb3b082b07cd1d1
if [ ! -d third_party/aasist ]; then
  git clone https://github.com/clovaai/aasist.git third_party/aasist
fi
git -C third_party/aasist checkout -q "$COMMIT"
PYTHON="${PYTHON:-python3.11}"
[ -d .venv ] || "$PYTHON" -m venv .venv
.venv/bin/pip install -r requirements.txt
