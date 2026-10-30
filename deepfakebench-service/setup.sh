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
# Extra detectors (v1.0.1 release) and their ImageNet backbones. A failed download leaves that detector unloaded.
for f in effnb4 ucf spsl; do
  [ -f weights/${f}_best.pth ] || curl -L -o weights/${f}_best.pth "$RELEASES/v1.0.1/${f}_best.pth"
done
mkdir -p weights/pretrained
if [ ! -f weights/pretrained/xception-b5690688.pth ]; then
  curl -L -o weights/pretrained.zip "$RELEASES/v1.0.0/pretrained.zip"
  unzip -oq weights/pretrained.zip pretrained/xception-b5690688.pth -d weights
  rm -f weights/pretrained.zip
fi
[ -f weights/pretrained/efficientnet-b4-6ed6700e.pth ] || \
  curl -L -o weights/pretrained/efficientnet-b4-6ed6700e.pth \
  https://github.com/lukemelas/EfficientNet-PyTorch/releases/download/1.0/efficientnet-b4-6ed6700e.pth
shasum -a 256 -c <<SUMS
dd61186f9ac8e99aae85982cae338b555dfaeef042f6b699e5a55cae3998ba47  weights/xception_best.pth
8cae4375589dd915d9a0a881101bed1bbb4e9887e35e63b024388f1ca25ff869  weights/shape_predictor_81_face_landmarks.dat
74cbd82d7be1bf5e6adec717824274a95b4509b02e1e78401608d32b3cbeaf0f  weights/effnb4_best.pth
4afa2517feeb473024e1b73049bfa61ce446eb4da14d17c864f2e2a76b3223e5  weights/ucf_best.pth
7305d660c68aa6ac138f8d59c068832a43244f390fa6e54355f211d81bc246bd  weights/spsl_best.pth
b56906886cbaf573fc8819216d2dcc753fb564fa81a7733a0f2620b2a1973f7a  weights/pretrained/xception-b5690688.pth
6ed6700e361e3878dc53f285f3df4abf9f39f6da23545cac065b7dc9467a8959  weights/pretrained/efficientnet-b4-6ed6700e.pth
SUMS

PYTHON="${PYTHON:-python3.11}"
[ -d .venv ] || "$PYTHON" -m venv .venv
# dlib builds from source: needs cmake and libpng (brew install cmake libpng).
CMAKE_PREFIX_PATH="${CMAKE_PREFIX_PATH:-/opt/homebrew}" .venv/bin/pip install -r requirements.txt
