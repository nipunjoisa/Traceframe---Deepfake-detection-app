# Layer 1 on `2_deepfake_face.webm`: is this clip in its domain?

Written 2026-10-30. Report only; nothing was changed to alter the result. This is evidence for the product, not a bug.

## Result (reproduced just now on the frozen checkpoint)

| field | value |
|---|---|
| decision | real, so NOT_DETECTED |
| video logit | -2.6165 (operating threshold 1.9634, so 4.58 below it) |
| p(fake), temperature 1.354 | 0.1265 |
| Layer 1 `confidence` (in "real") | 0.873 |
| `ood_score` (unseen-content, raw) | 1398.56 (in-sample p95 reference 883.87) |
| encoder build | ffmpeg 9.0.2, libx264 core 165 r3222 b35605a (the reference build, no warning) |
| recipe / device | r2 / mps |

Same numbers as the overnight run (`docs/layer1-demo-clips-final-2026-10-30.json`): the frozen checkpoint is deterministic here.

For comparison, from the same run: `1_real_face.mp4` logit -2.29, ood 1344.0; `3_tts_no_face.mp4` logit -1.84, ood 2028.2. The deepfake's score is not near the threshold and is lower (more "real") than the genuine Obama clip. Its ood score is in the same range as both other clips, so it carries no signal here either (consistent with dfd-v2 `reports/m40-final-freeze.md`: the score separates datasets, not generators).

## What the clip is

- Source (from `scripts/fetch-demo-clips.sh`): the RepresentUs "Putin" ad (2020), a Wikimedia Commons file, CC BY 3.0, "disclosed by its makers as not real".
- **Generator or method: not recorded anywhere in this repo or in the file's metadata** (ffprobe tags hold only language, duration and `ENCODER=Lavf58.45.100`). I have not looked it up, so I cannot say whether it is a face swap, a reenactment, or a full-face synthesis, or which tool made it. Nothing below assumes one.
- Container and streams (ffprobe): Matroska/WebM, 33.4 s, 1.43 MB, ~343 kb/s overall; video VP9 yuv420p, **1920x1080**, 24000/1001 fps; audio Opus stereo 48 kHz.

## Is it in Layer 1's domain?

What Layer 1's face stream was trained and evaluated on (dfd-v2 `reports/m40-final-freeze.md`, `reports/layer1_freeze/layer1_v1/MODEL_CARD.md`):

- Training: 3 GenVidBench + 3 CoCoVideo + 2 **face (FF++/DF40)** clips per step, with the DF40 face-swap method `simswap` held out. DF26 never used.
- DF40 covers 10 face-swap and 13 face-reenactment video methods (`reports/df40-hf-mirror.md`). Which of those methods the frozen model saw in training, beyond the held-out simswap, is not stated in the files I read, and I did not check the training manifests.
- Model card: "Single face source: any face-forgery behaviour rests on one family of face data (FF++ / DF40 origin) ... no evidence of generalisation to other face sources." FF++ and DF40 are research datasets of YouTube-type clips; this is a 1080p political ad.

Even inside its own face data the miss rate is high. At the pooled threshold, detection of fakes (12k checkpoint, `m40-final-freeze.md`):

| set | n real | FPR reals | detection of fakes |
|---|---|---|---|
| face test_seen r2 | 140 | 0.057 | 0.364 |
| face simswap hold-out r2 | 280 | 0.064 | 0.495 |

So on in-distribution FF++/DF40 face fakes Layer 1 misses about 64% (test_seen) and about 50% (held-out simswap). The same file's cross-machine check also lists a real FF++ Deepfakes video (`008_990`, logit 0.174) and an FF++ FaceSwap video (`033_097`, logit 1.910) both decided "real (fake missed)" on the ASUS machine. A miss on one face deepfake is therefore expected behaviour, not an outlier.

Input handling that may matter (inference, not measured): recipe r2 re-encodes to a 256-px short side, samples 8 frames and stretches them to 224x224 (`docs/LAYER1_USAGE.md` section 4). In a 1080p wide shot a face is a small part of those pixels; FF++/DF40 face training clips are typically closer to the face. I did not measure the face size in this clip, so this is a hypothesis.

## What this does and does not show

- It is not evidence that Layer 1 is broken: the checkpoint hash, build and recipe are the reference ones, and the result reproduces exactly.
- It is consistent with the documented limits (single face-data family; 0.364 / 0.495 detection on in-distribution face fakes at the threshold). It is one clip, so it supports no rate.
- The platform correctly shows it as a Layer 1 NOT_DETECTED with the limitations attached ("weak evidence, not a clearance"), while DeepFakeBench and AASIST returned DETECTED. The disagreement notice in the UI covers exactly this case.
- Open questions this does not answer: which method made the ad; whether it falls in a DF40 method the model trained on; how large the face is in the sampled frames.
