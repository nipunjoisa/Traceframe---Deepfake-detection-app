#!/bin/sh
# Fetches the official DeepfakeBench code (pinned commit) and its published
# pretrained Xception weights + dlib landmark model, then installs .venv.
set -e
cd "$(dirname "$0")"
COMMIT=f188b1c105465e2e5377eb536a95022ae0e4522d
RELEASES=https://github.com/SCLBD/DeepfakeBench/releases/download
if [ ! -d third_party/DeepfakeBench ]; then
  git clone https://github.com/SCLBD/DeepfakeBench.git third_party/DeepfakeBench
fi
git -C third_party/DeepfakeBench fetch -q --depth 200 origin main || true
git -C third_party/DeepfakeBench checkout -q "$COMMIT"

mkdir -p weights
[ -f weights/xception_best.pth ] || curl -L -o weights/xception_best.pth "$RELEASES/v1.0.1/xception_best.pth"
[ -f weights/shape_predictor_81_face_landmarks.dat ] || \
  curl -L -o weights/shape_predictor_81_face_landmarks.dat "$RELEASES/v1.0.0/shape_predictor_81_face_landmarks.dat"
shasum -a 256 -c <<SUMS
dd61186f9ac8e99aae85982cae338b555dfaeef042f6b699e5a55cae3998ba47  weights/xception_best.pth
8cae4375589dd915d9a0a881101bed1bbb4e9887e35e63b024388f1ca25ff869  weights/shape_predictor_81_face_landmarks.dat
SUMS

PYTHON="${PYTHON:-python3.11}"
[ -d .venv ] || "$PYTHON" -m venv .venv
# dlib builds from source: needs cmake and libpng (brew install cmake libpng).
CMAKE_PREFIX_PATH="${CMAKE_PREFIX_PATH:-/opt/homebrew}" .venv/bin/pip install -r requirements.txt
