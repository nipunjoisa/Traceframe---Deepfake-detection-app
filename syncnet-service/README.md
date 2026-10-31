# SyncNet service (audio-visual synchrony)

Measures whether the audio and the speaker's lips are in sync, for TraceFrame (`av.temporal.syncnet`). It wraps
[joonson/syncnet_python](https://github.com/joonson/syncnet_python) (Chung and Zisserman, "Out of time: automated
lip sync in the wild", ACCV Workshop 2016) with the reference pipeline: 25 fps conversion, S3FD face detection, shot
detection, IoU face tracking, 224x224 face crops with the matching audio, SyncNet's audio-to-lip distance profile.
It reports an offset in frames and SyncNet's own confidence, UNCALIBRATED, never a combined score.

## Licence (read before using)
- Code (`syncnet_python`): MIT.
- **Weights: Oxford VGG SyncNet release, research use only.** The Oxford page (www.robots.ox.ac.uk/~vgg/software/lipsync/)
  was unreachable from this machine when this was set up; the wording used here is the one quoted by the Hugging Face
  mirror `nawta/syncnet`: the model "can be used for research purposes under Creative Commons Attribution License".
  The S3FD face detector (`sfd_face.pth`) has no separate terms stated. This engine is therefore for research and
  evaluation of the platform, not for commercial or production use; the licence line is on the engine's card.
- Please cite Chung and Zisserman (2016) when using results.

## Setup
```bash
./setup.sh          # clones the pinned code, downloads and checksums the weights, creates .venv
npm run syncnet     # from the repo root: serves on http://127.0.0.1:9400
```
Weights source that worked: Hugging Face `nawta/syncnet` (byte-identical mirror of the Oxford files; the Oxford host timed out).
SHA-256 `syncnet_v2.model` 961e8696f888fce4f3f3a6c3d5b3267cf5b343100b238e79b2659bff2c605442,
`sfd_face.pth` d54a87c2b7543b64729c9a25eafd188da15fd3f6e02f0ecec76ae1b30d86c491 (both match the values the mirror publishes).
`SYNCNET_API_URL=http://127.0.0.1:9400/score` in `server/.env`. Own venv: nothing is installed into the TraceFrame or dfd-v2 environments.

## Verdict mapping
Offsets are in frames at 25 fps (40 ms). Positive: audio ahead of the lips; negative: audio behind.

| measurement | outcome |
|---|---|
| no audio, no face, silent audio, clip or face track shorter than 4 s | INCONCLUSIVE, `NOT_APPLICABLE` |
| SyncNet confidence below the floor (3.0) | INCONCLUSIVE, `NOT_APPLICABLE` (a face that is not speaking, or audio that is not speech) |
| confidence at or above the floor and \|offset\| <= 1 frame | NOT_DETECTED |
| confidence at or above the floor and \|offset\| >= 3 frames | DETECTED |
| confidence at or above the floor and \|offset\| = 2 frames | INCONCLUSIVE (marginal) |

### How the thresholds were chosen (honestly: on controlled variants, not a validation set)
There is no labelled data here, so thresholds come from controlled variants of demo clip 1 (a real speaker, 10 s):
| variant | offset | confidence |
|---|---|---|
| original | 0 | 8.0 to 8.3 |
| audio advanced 5 / 10 frames | +5 / +10 | 8.0 / 8.3 |
| audio delayed 80 ms (2 frames) | -2 | 7.9 |
| audio delayed 120 ms (3 frames) | -3 | 7.9 |
| audio delayed 200 / 400 ms | -5 / -10 | 7.9 / 8.0 |
| tone instead of speech | -10 (meaningless) | 0.33 |
| pink noise instead of speech | -9 (meaningless) | 0.38 |
| speech from a different clip (wrong speech) | +5 (meaningless) | 1.14 |
- Offsets are recovered exactly, so the in-sync band is set by perception and encoder jitter, not by estimator error:
  up to 1 frame (40 ms) is in sync, 3 or more (120 ms) is out of sync, 2 is the marginal band.
- Speech lands at confidence 7 to 8 and non-speech at 0.3 to 1.1; the floor 3.0 sits in that gap. Consequence: **speech
  that does not match the lips (wrong speech) has low confidence too and reads as INCONCLUSIVE, not DETECTED**. SyncNet's
  confidence cannot tell "not speaking" from "speaking something else".
- Container start-time offsets (e.g. ffmpeg `-itsoffset`) are normalised away by the 25 fps conversion; only offsets in
  the content are measured. All thresholds are overridable with `SYNCNET_SYNC_MAX_OFFSET`, `SYNCNET_DESYNC_MIN_OFFSET`,
  `SYNCNET_CONFIDENCE_FLOOR` and were not tuned to make any demo clip look better.

## Reliability note (CPU stalls)
Single S3FD forward passes on CPU were seen to stall at random for 25 s up to 15 minutes (not content dependent;
reproduced with one thread, with mkldnn off, and on MPS, which was worse). So all torch work runs in a worker process
that is killed and restarted when a call exceeds its timeout (`SYNCNET_DETECT_TIMEOUT_S`, `SYNCNET_SCORE_TIMEOUT_S`),
faces are detected on every 5th frame (`SYNCNET_DETECT_STRIDE`, tracks are interpolated), only the first 10 seconds are analysed
(`SYNCNET_MAX_SECONDS`), and an analysis has a hard budget (`SYNCNET_TIME_BUDGET_S`, 100 s). A stalled analysis returns an HTTP 504, which TraceFrame
reports as INCONCLUSIVE (engine failed or timed out); it is never read as desynchronisation.
