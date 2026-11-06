> DeMamba was later removed from the project by the owner on 6 Nov 2026.

# Full-scene generated-video detectors: survey and shortlist (1 Nov 2026)

Everything below was checked from the official repository, the paper page or the file itself on 1 Nov 2026, not from memory. "Verified" means I read it or downloaded it; "not verified" is said where a fact could not be checked.

**Outcome:** two built (AIGVDet, DeMamba third-party checkpoint; DeMamba disabled by default, see the ruling below), four not built. No unverifiable detector was substituted and no per-frame image detector was needed.

**Ruling (2 Nov 2026, by the project driver, made AFTER seeing the 1 Nov sanity run; not pre-registered):** DeMamba is built but **disabled by default** (`DEMAMBA_ENABLED=1` turns it on). Reasons: it flagged 13 of 50 real clips (26%) and scored the real-face demo clip 0.9987, so a DETECTED from it carries almost no information; and its only available checkpoint is an unverified third-party fine-tune. While disabled it has no verdict row and the engine-status panel lists it as "Disabled by default" with that reason. No threshold was changed.

**Owner decision (3 Nov 2026, reverses the 2 Nov ruling above):** DeMamba is now **ON by default** (`DEMAMBA_ENABLED=0` turns it off). The owner made this after seeing the numbers. The earlier reasons are unchanged and stay on its card: it flagged 13 of 50 real clips (26%) and scored the real-face demo clip 0.9987, and its only checkpoint is an unverified third-party fine-tune. Headline logic was not changed; with DeMamba on, the demo clips' headlines are listed in `docs/demo-day-checklist.md` (run: `docs/engines-demo-clips-demamba-on-2026-11-06.json`).

## Candidate table

| # | Candidate | Official repo | Weights | Code licence | Weights licence | Go / no-go |
|---|---|---|---|---|---|---|
| 1 | AIGVDet (Bai et al., arXiv 2403.16638, PRCV 2024) | github.com/multimediaFor/AIGVDet (commit 5e0d5dd, last push 2025-03-21) | Google Drive (README link): `original.pth` and `optical.pth` (270 MB each), RAFT `raft-things.pth` (20 MB) | none in the repo (no LICENSE file); README: "released only for academic research. Commercial usage is strictly prohibited" | same statement (README covers code and dataset) | **GO** |
| 2 | DeMamba (built, **off by default**) (Chen et al., arXiv 2405.19707) | github.com/chenhaoxing/DeMamba (Apache-2.0, pushed 2026-09-02) | **No official checkpoint**: no release, README links only the GenVideo data. Third-party: huggingface.co/Ahsanz/DeMamba-GenVideo100K `best_acc.pth` (480 MB) | Apache-2.0 | third-party card says apache-2.0 (the uploader's claim; X-CLIP weights inside are Microsoft's, MIT per their repo, not re-verified) | **GO, labelled third-party fine-tune** |
| 3 | D3 (Zheng et al., ICCV 2025) | github.com/Zig-HS/D3 (MIT) | none needed: training-free on a frozen backbone (X-CLIP / CLIP / DINO etc. downloaded from Hugging Face) | MIT | backbone licences not checked | **NO-GO**: no decision threshold (see below) |
| 4 | ReStraV (Internò et al., NeurIPS 2025, arXiv 2507.00583) | github.com/ChristianInterno/ReStraV (Apache-2.0) | **none released**: `*.pt`, `*.npy` are git-ignored, no releases; the README makes you download training data and run `train.py` | Apache-2.0 | n/a | **NO-GO**: no weights to obtain |
| 5 | UNITE (Kundu et al., CVPR 2025) | none found: GitHub repo search and Hugging Face search for UNITE / synthetic video detector returned nothing; CVPR and arXiv pages list the paper only | none found | n/a | n/a | **NO-GO**: no release found (not proof none exists) |
| 6 | Per-frame image detectors (UnivFD, NPR) | not examined | not examined | not examined | not examined | **Not needed**: reserved as a last resort, which was not reached |

## 1. AIGVDet: go

- **What it is.** Two ResNet-50 classifiers, one on RGB frames, one on RAFT optical-flow pictures of adjacent frames; the authors' video score is 0.5 x mean RGB probability + 0.5 x mean flow probability. That mean is the model's own design (one model, two views); the two branch means are also shown in the evidence list.
- **Training data (paper, arXiv HTML, verified):** 550 text-to-video clips from **one** generator (Moonvalley) and 550 real YouTube-VOS clips, 95 RGB frames and 94 flow maps per clip, 448 x 448 crops, JPEG augmentation. Tested on VideoCrafter, Pika, NeverEnds, Emu, VideoPoet, Hotshot, Sora and others (GOT reals).
- **Threshold.** The paper states a video-level threshold of **0.1**; the repository code and README use **`-t 0.5`** (`demo.py` default 0.5, `test.py` example `-t 0.5`). I used the code default 0.5 (fewer false positives, and it is what the shipped program does) and recorded the discrepancy on the card. Not tuned.
- **Input.** RGB frames and optical flow between consecutive frames, centre crop 448 x 448; no audio.
- **Speed here (Apple M-series).** MPS: 2.2 to 6 s per clip with 8 adjacent-frame pairs (the reference scores every frame: minutes). CPU: 8 to 17 s.
- **Dependencies.** Repo pins python 3.9 and torch 2.0 + CUDA 11.7 in a comment; it runs unchanged on torch 2.5.1, python 3.11, MPS (only deprecation warnings). `alt_cuda_corr` is an optional CUDA extension and is not needed.
- **Weights provenance (verified).** I downloaded `optical.pth` from the Google Drive folder named in the README and from the Hugging Face mirror `OrkaZeta/AIGVDet`: **identical SHA-256** (23a167ba...). RAFT `raft-things.pth` from the README's Drive file and from the mirror: identical (fcfa4125...). The Drive download of `original.pth` stalled twice, so `original.pth` comes from the mirror only (c2df6f47...); its twin `optical.pth` matching byte for byte is the only evidence that the mirror is faithful, and the card says so.
- **Safety.** Loaded with `weights_only=True`; no unpickling of arbitrary objects.
- **Family:** `aigvdet-moonvalley`. Different from Layer 1 (GenVidBench, CoCoVideo, FF++/DF40): Moonvalley is not among their listed sources.

## 2. DeMamba: built, but disabled by default (third-party fine-tune)

- **What it is.** X-CLIP ViT-B/16 frame encoder plus a Mamba head over patch sequences, trained on GenVideo; clip score from 8 frames sampled at 2 fps (or ceil(8/length) fps for clips shorter than 4 s).
- **Official checkpoint.** None: the official repo releases code and data only. The only downloadable weights are by an individual (Ahsanz, model created 2026-10-21, 0 downloads when checked), self-described as "our own trained weights, not the official release". Treated as a **provenance risk**: SHA-256 recorded (f89897c7...; equals the Hugging Face LFS id, so the download is complete and untampered in transit), the card says "third-party fine-tune", the verdict is shown with its limitations.
- **Training data (the checkpoint's own card):** GenVideo-100K (10,000 samples per forgery category; generators include ZeroScope, I2VGen-XL, SVD, VideoCrafter, Pika, DynamiCrafter, SD, SEINE, Latte, OpenSora; reals from Kinetics-400 / Youku), 30 epochs, best epoch 15, lr 1e-6.
- **Uploader's own validation (card):** accuracy 88.7%, AUC 96.7% on the full GenVideo validation set; **real recall 0.83** (about 17% of real clips flagged); Sora AP 0.21 (56 clips). Reported on the card so a reader sees them.
- **Threshold:** sigmoid 0.5, as in the uploader's standalone evaluation script (SHA-256 ffcb2719..., pinned, reviewed by me: plain PyTorch, no network use outside `main()`, which is not imported).
- **Safety.** `torch.load(..., weights_only=True)` works on this file (a dict of tensors and an epoch integer), so it is safe to load. No code from the checkpoint is executed.
- **Dependencies.** The Mamba scan is pure PyTorch (no CUDA kernels, no `mamba_ssm`): it runs on MPS and CPU. Needs `transformers` for the X-CLIP vision model (pinned 4.46.3), plus pandas / scikit-learn only because the pinned script imports them.
- **Speed here.** 0.2 to 4 s per clip (MPS), first call about 30 s of model load.
- **Family:** `genvideo-100k`. Generators such as Pika, ModelScope and VideoCrafter-class models appear in GenVideo and also (as families of generator, not as the same files) in GenVidBench, which Layer 1 trained on, so some generator overlap with Layer 1's data is possible. No shared files were established; the cards do not claim independence from Layer 1.

## 3. D3: no-go

D3 is training-free: it scores a clip by the standard deviation of second-order feature differences. `eval.py` computes `average_precision_score` on that raw number and **contains no decision threshold**; the README documents none, and the code requires CUDA (`.cuda()`). The brief's rule is "authors' default threshold, no tuning on demo clips or the sample set". A threshold would have to be chosen by me from data, which is exactly what is forbidden. Revisit if a published operating point appears.

## 4. ReStraV: no-go

The repo trains a small MLP on DINOv2 trajectory features and writes `model.pt`, `mean.npy`, `std.npy`, `best_tau.npy` locally; none are published (git-ignored patterns, no releases, no Hugging Face model found). Obtaining the training data (a VidProM subset and Video Similarity Challenge reals) and training our own classifier would make the model, its data and its threshold ours, not a vetted detector. Not done.

## 5. UNITE: no-go

CVPR 2025 paper (SigLIP-So400M features + transformer). No repository or checkpoint located on GitHub or Hugging Face, and the paper pages link none. Could not verify any release; not substituted.

## 6. Per-frame image detectors

Not evaluated: two video-native detectors were obtainable, so the "last resort, labelled image-trained, applied per frame" route was not taken.

## What was not checked

Licence of the X-CLIP weights embedded in the DeMamba checkpoint beyond the Microsoft repo's MIT statement; whether the AIGVDet authors' README licence sentence covers the weights (it covers "the code and dataset"); AIGVDet `original.pth` against the Google Drive original.
