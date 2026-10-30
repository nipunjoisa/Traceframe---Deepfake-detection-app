# DeepfakeBench service

Face-forgery scoring for TraceFrame. It wraps the official [SCLBD/DeepfakeBench](https://github.com/SCLBD/DeepfakeBench) **Xception** detector, pinned to commit `f188b1c`, with the project's **published pretrained weights** (`xception_best.pth`, release v1.0.1, trained on FaceForensics++ c23) and its own dlib face preprocessing (`shape_predictor_81_face_landmarks.dat`, release v1.0.0). It is CPU-capable and uses CUDA if available.

**Trained on FaceForensics++; real-world video is outside the validated range.** Scores are raw, uncalibrated model outputs. In TraceFrame the result is `face.spatial.deepfakebench`, always labelled UNCALIBRATED.

## Run

Requires Python 3.10+ (tested with 3.11). dlib is built from source, so it also needs `cmake` and `libpng` (`brew install cmake libpng`).

```bash
cd deepfakebench-service
./setup.sh                 # clones the official repo, downloads + checksums weights, creates .venv
.venv/bin/uvicorn app:app --host 127.0.0.1 --port 9200
```

From the repo root, `npm run deepfakebench` starts it. Point the API at it in `server/.env` and restart the API:

```
DEEPFAKEBENCH_API_URL=http://127.0.0.1:9200/score
```

### Build troubleshooting (macOS)

- **`ld: tapi error … MacOSX27.0.sdk … unknown architecture`** (CMake cannot compile a test program): the default Command Line Tools SDK is unusable. Build against an installed SDK that works, e.g. `export SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk`, then rerun `./setup.sh`.
- **`pngpriv.h: fatal error: 'fp.h' file not found`**: dlib's bundled libpng does not build with newer SDKs. `brew install libpng` and keep `CMAKE_PREFIX_PATH=/opt/homebrew` (setup.sh sets it) so dlib uses the system libpng.

## Detectors (model zoo)

One process serves four official DeepfakeBench detectors, each scored and reported on its own. `POST /score` is Xception (original route); `POST /score/<name>` selects `xception`, `efficientnetb4`, `ucf` or `spsl`. `GET /health` lists the loaded detectors. TraceFrame treats each as a separate engine (`DEEPFAKEBENCH_API_URL`, `DEEPFAKEBENCH_EFFNB4_API_URL`, `DEEPFAKEBENCH_UCF_API_URL`, `DEEPFAKEBENCH_SPSL_API_URL`); results are never averaged, voted or fused. All four share FaceForensics++ c23 training data, so agreement between them is not independent corroboration. Faces are extracted once per upload and shared (a small in-memory cache keyed by the file hash).

All checkpoints are the project's published v1.0.1 release files, strict-loaded (no missing or unexpected keys); UCF is scored with its shared-forgery head only, which is the official inference path. `DFB_DETECTORS` (default `xception,efficientnetb4,ucf,spsl`) selects which are loaded; one whose weights are missing is skipped, not fatal.

## What it does

1. Samples `DFB_NUM_FRAMES` (default 32, as in DeepfakeBench's test config) frames evenly across the video.
2. For each frame, detects the largest face and aligns/crops it to 256×256 using `extract_aligned_face_dlib` from the official `preprocessing/preprocess.py`.
3. Normalises each face exactly like the DeepfakeBench test loader (RGB, /255, mean = std = 0.5) and runs the Xception backbone and classifier. The fake probability is `softmax(logits)[:, 1]` (class 1 = fake in DeepfakeBench).
4. The video-level score is the **mean** of the frame probabilities (the same aggregation as DeepfakeBench's video-level metrics). `outcome` is `DETECTED` if the mean is above 0.5, otherwise `NOT_DETECTED`. `confidence` is `max(mean, 1 − mean)`; TraceFrame reports reads below `ENGINE_MIN_CONFIDENCE` (0.6) as INCONCLUSIVE. **No thresholds were tuned.**
5. Evidence includes the frames sampled, the frames with a face, and the mean/min/max per-frame fake probability. Per-frame scores are returned in `frames`.
6. If a face is found in fewer than `DFB_MIN_FACE_FRAMES` (default 4) sampled frames, the result is `OUT_OF_VALIDATED_RANGE` / INCONCLUSIVE, with the reason.

| Variable | Default | Meaning |
|---|---|---|
| `DFB_NUM_FRAMES` | `32` | Frames sampled per video |
| `DFB_MIN_FACE_FRAMES` | `4` | Minimum frames with a face to score |
| `DFB_MAX_UPLOAD_MB` | `100` | Reject larger uploads |
| `DFB_REPO_DIR`, `DFB_WEIGHTS`, `DFB_LANDMARKS` | under this folder | Locations of the official code and weights |

## Observed results (no tuning)

These were run on CPU (Apple M5), about 15 s per video at 32 frames.

| Clip | Source | Mean fake probability | Per-frame range | Outcome |
|---|---|---|---|---|
| Real: 2016-03-12 White House weekly address (30 s cut) | Wikimedia Commons, public domain | 0.037 | 0.005–0.146 (26/32 frames had a face) | NOT_DETECTED |
| Deepfake: RepresentUs "Putin" ad (2020) | Wikimedia Commons, CC BY 3.0, disclosed as not real | 0.722 | 0.292–0.957 (22/24 face frames > 0.5) | DETECTED |
| Deepfake: RepresentUs "Kim Jong-Un" ad (2020) | Wikimedia Commons, CC BY 3.0, disclosed as not real | 0.203 | 0.012–0.482 | **NOT_DETECTED (missed)** |
| No face (TTS clip over a plain background) | generated locally | — | 0/32 frames with a face | INCONCLUSIVE (OUT_OF_VALIDATED_RANGE) |

It caught one of the two known deepfakes and missed the other. That is consistent with the well-known poor cross-dataset generalisation of FF++-trained detectors. Treat its NOT_DETECTED as weak evidence.
