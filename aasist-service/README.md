# AASIST service

Synthetic-speech (spoofing) scoring for TraceFrame. It wraps the official [clovaai/aasist](https://github.com/clovaai/aasist) model and its **pretrained ASVspoof2019 LA weights** (MIT licence), pinned to commit `a04c986`. It runs on CPU and uses CUDA if available.

**Validated only on ASVspoof2019 LA.** Real-world audio is outside the validated range, and scores are raw, uncalibrated model outputs. In TraceFrame the result is `audio.frequency.aasist`, always labelled UNCALIBRATED.

## Run

Requires FFmpeg on `PATH` and Python 3.10+ (tested with 3.11).

```bash
cd aasist-service
./setup.sh                 # clones the official repo + weights into third_party/, creates .venv
.venv/bin/uvicorn app:app --host 127.0.0.1 --port 9100
```

From the repo root, `npm run aasist` starts it. Point the API at it in `server/.env` and restart the API:

```
AASIST_API_URL=http://127.0.0.1:9100/score
```

## What it does

1. Extracts the first audio stream with FFmpeg as 16 kHz mono float32.
2. Scores the first 64,600 samples (≈4.04 s), tile-repeating shorter clips, exactly as the official evaluation code (`data_utils.pad`). Output class 1 is bona fide, so the official CM score is the bona fide logit.
3. Scores up to `AASIST_MAX_WINDOWS` further non-overlapping 4.04 s windows. These are reported as evidence only and do not change the outcome.
4. `outcome` is the argmax of the two classes (`DETECTED` = spoof scored higher). `confidence` is the softmax of the uncalibrated logits. TraceFrame gates this uncalibrated engine on its margin from its own boundary, `2|p-0.5|` against `ENGINE_MIN_MARGIN` (default 0.2); a marginal read is reported INCONCLUSIVE.
5. `applicability` is `OUT_OF_VALIDATED_RANGE` when the clip is shorter than the 4.04 s input window or essentially silent (RMS < 0.001).

| Variable | Default | Meaning |
|---|---|---|
| `AASIST_VARIANT` | `AASIST` | `AASIST` or `AASIST-L` (both weights ship with the repo) |
| `AASIST_REPO_DIR` | `third_party/aasist` | Location of the official repo |
| `AASIST_MAX_WINDOWS` | `10` | Extra windows to score as evidence |
| `AASIST_MAX_UPLOAD_MB` | `100` | Reject larger uploads |

## API

- `GET /health` → `{status, model, device, input_seconds}`
- `POST /score` with the file as the raw request body (what the TraceFrame adapter sends) or as multipart field `file`. It returns `outcome`, `confidence`, `score`, `applicability`, `applicability_reason`, `finding`, `duration_s`, `evidence` and `windows`. A file with no audio stream returns `422`.

## Known behaviour

Not tuned or recalibrated. In local tests, macOS `say` TTS scored spoof ≈1.0, and a clean read-speech clip scored bona fide (spoof 0.02). However, real broadcast speech (JFK's 1961 inaugural address) was also scored as spoof (0.58 on the first window, 0.9997 on the second). Expect false positives on real-world, compressed or old recordings. That is the out-of-domain problem the validation note warns about.
