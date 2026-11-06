# Full-scene generated-video detector (AIGVDet)

One engine for TraceFrame that looks at the whole frame and its motion (not a face crop), served on port 9500 (`npm run fullscene`): `POST /score/aigvdet`. It runs in a killable torch worker with an 80 s budget (TraceFrame allows 100 s); a stall, error or unreadable file is INCONCLUSIVE, never a crash and never NOT_DETECTED. Run `sh setup.sh` once (venv, pinned clone, weights from Hugging Face, SHA-256 check; `sh verify-weights.sh` re-checks them and fails with a plain message on any mismatch).

| | AIGVDet |
|---|---|
| What it looks at | ResNet-50 on RGB frames + ResNet-50 on RAFT optical-flow pictures of adjacent frames |
| Training data (family) | 550 Moonvalley text-to-video clips vs 550 YouTube-VOS reals (`aigvdet-moonvalley`) |
| Code | github.com/multimediaFor/AIGVDet @ 5e0d5dd (no licence file; README: academic research only, commercial use prohibited) |
| Weights | Official Google Drive release. `optical.pth` and RAFT `raft-things.pth` re-downloaded from both Drive and the HF mirror OrkaZeta/AIGVDet and byte-identical (SHA-256 match); `original.pth` from the mirror only |
| Decision rule | authors' code default: 0.5 x RGB mean + 0.5 x flow mean >= 0.5 (the paper evaluates at 0.1; not used) |
| Speed (Apple M-series, MPS) | 2 to 6 s per clip |

SHA-256 of every loaded file is in `weights.sha256`; the service refuses to start on a mismatch and reports the digests in `/health`. **Safety**: every checkpoint is loaded with `torch.load(..., weights_only=True)`, so a pickle payload cannot execute; weights are not in git.

Deviations from the AIGVDet reference demo, for speed (also on the card): 8 adjacent-frame pairs spread over the clip instead of every frame; frames larger than 960 px on the long side are shrunk before optical flow. The reference writes flow pictures with OpenCV and reads them with PIL, which swaps R and B; the same swap is reproduced.

Not applicable (INCONCLUSIVE, `not_applicable`): fewer than 10 frames, shorter side under 224 px, no readable video, fewer than 3 flow pairs.

The threshold is the authors' default and was **not** tuned on any demo or sample clip. The engine is UNCALIBRATED; the platform's margin gate (`ENGINE_MIN_MARGIN` 0.2) turns reads near the boundary into INCONCLUSIVE (marginal).

DeMamba, a second detector once served here, was removed from the project by the owner on 6 Nov 2026.
