> DeMamba was later removed from the project by the owner on 6 Nov 2026.

# Full-scene engines: sanity run, 1 Nov 2026

**This is a sanity check, not an accuracy benchmark.** 50 real + 50 fake clips, one run each, no threshold was changed after seeing any of it, and the numbers must not be quoted as detector accuracy.

## What was run, and what was not

- **CoCoVideo was not available.** The brief asked for 100 local CoCoVideo samples. On this machine `dfd-data/raw/cocovideo/CoCoVideo-26K.zip` is a 0-byte file (the download was rejected by a quota page), and the 200 `scratch/p38_infer_test/cocovideo/*.mp4` entries are dangling symlinks into an extracted folder that no longer exists. Only frame PNGs of it remain. So the CoCoVideo sanity run **could not be done**.
- **Substitute: the local GenVidBench set** (`dfd-data/scratch/p38_infer_test/genvidbench`, read in place; never copied, shared or committed). Fixed, label-blind selection: every second file by index, 50 real (Vript) and 50 fake (CogVideo 8, ModelScope 7, MuseV 7, Pika 7, SVD 7, Text2Video-Zero 7, VideoCrafter2 7). The script is `scripts/fullscene-sanity.py` (results were kept in a scratch folder, not committed).
- **Different from the brief's set in two ways that matter:** these fakes are **open-source / older generators** (not the closed-source commercial ones of CoCoVideo), and **Layer 1 was trained on GenVidBench**, so the Layer 1 column below is in-domain and not a fair comparison.

## Training-data overlap (checked)

- **AIGVDet** trained on Moonvalley only; none of this set's generators. Its paper tests on VideoCrafter and Pika, so those are generators it was *evaluated* on, not trained on.
- **DeMamba (third-party checkpoint)** trained on GenVideo-100K, whose generator list includes **VideoCrafter, Pika, SVD** (and ModelScope as a test generator). So on this set DeMamba is **partly in-domain** for VideoCrafter2 / Pika / SVD / ModelScope-type content; its results here say little about unseen generators.
- **Layer 1** trained on GenVidBench (including these generators): in-domain.

## Results (platform verdicts: the engine's own decision after the platform's margin gate, ENGINE_MIN_MARGIN 0.2)

### AIGVDet
| label | DETECTED | NOT_DETECTED | INCONCLUSIVE (marginal) | INCONCLUSIVE (other) |
|---|---|---|---|---|
| real (n=50) | 0 | 45 | 5 | 0 |
| fake (n=50) | 7 | 15 | 21 | 7 |

### DeMamba (third-party checkpoint)
| label | DETECTED | NOT_DETECTED | INCONCLUSIVE (marginal) | INCONCLUSIVE (other) |
|---|---|---|---|---|
| real (n=50) | 13 | 37 | 0 | 0 |
| fake (n=50) | 29 | 0 | 0 | 21 |

### Layer 1 (for reference; in-domain)
| label | DETECTED | NOT_DETECTED | INCONCLUSIVE (marginal) | INCONCLUSIVE (other) |
|---|---|---|---|---|
| real (n=50) | 0 | 48 | 2 | 0 |
| fake (n=50) | 37 | 8 | 5 | 0 |

Raw service decisions (before the margin gate): AIGVDet real 0/50 DETECTED, fake 17/50 DETECTED; DeMamba real 13/50 DETECTED, fake 29/50 DETECTED.

### Fakes by generator
**AIGVDet**

| generator (fakes) | n | DETECTED | NOT_DETECTED | INCONCLUSIVE |
|---|---|---|---|---|
| CogVideo | 8 | 6 | 0 | 2 |
| ModelScope | 7 | 0 | 5 | 2 |
| MuseV | 7 | 0 | 5 | 2 |
| Pika | 7 | 1 | 1 | 5 |
| SVD | 7 | 0 | 4 | 3 |
| Text2Video-Zero | 7 | 0 | 0 | 7 |
| VideoCrafter2 | 7 | 0 | 0 | 7 |

**DeMamba**

| generator (fakes) | n | DETECTED | NOT_DETECTED | INCONCLUSIVE |
|---|---|---|---|---|
| CogVideo | 8 | 8 | 0 | 0 |
| ModelScope | 7 | 7 | 0 | 0 |
| MuseV | 7 | 0 | 0 | 7 |
| Pika | 7 | 7 | 0 | 0 |
| SVD | 7 | 0 | 0 | 7 |
| Text2Video-Zero | 7 | 0 | 0 | 7 |
| VideoCrafter2 | 7 | 7 | 0 | 0 |

**Layer 1**

| generator (fakes) | n | DETECTED | NOT_DETECTED | INCONCLUSIVE |
|---|---|---|---|---|
| CogVideo | 8 | 8 | 0 | 0 |
| ModelScope | 7 | 7 | 0 | 0 |
| MuseV | 7 | 1 | 4 | 2 |
| Pika | 7 | 7 | 0 | 0 |
| SVD | 7 | 2 | 2 | 3 |
| Text2Video-Zero | 7 | 7 | 0 | 0 |
| VideoCrafter2 | 7 | 5 | 2 | 0 |

## Reading it

- **Neither engine is degenerate** (neither says almost everything DETECTED nor almost everything NOT_DETECTED), (see the ruling at the end: DeMamba was nevertheless switched off by default for its false-positive rate and unverified provenance).
- **AIGVDet is conservative**: no real clip in the raw decisions was flagged (0/50) and 17/50 fakes raw; after the margin gate only 7 fakes stay DETECTED and 21 become INCONCLUSIVE (marginal). It says NOT_DETECTED on most ModelScope, MuseV and SVD clips, i.e. a NOT_DETECTED from it is weak evidence, as the card states.
- **DeMamba false-positives on real video**: 13/50 of the real clips (its uploader reports a real recall of 0.83 on GenVideo, i.e. about 17%; here 26%), and it flagged the real White House demo clip 1 at 0.9987. A DETECTED from it must never be read as proof. Its high recall on VideoCrafter2/Pika/ModelScope/CogVideo partly reflects overlap with its training generators.
- **Short clips are not applicable**: the 7 Text2Video-Zero fakes (8 frames at 4 fps) are INCONCLUSIVE not_applicable for AIGVDet, and DeMamba needs 8 sampled frames so the MuseV, SVD and Text2Video-Zero clips (1 to 2 s) are not applicable: INCONCLUSIVE, not a false negative.
- **Agreement with Layer 1**: AIGVDet 54 of 62 clips where both gave a definite verdict; DeMamba 62 of 77 clips where both gave a definite verdict. Layer 1 is in-domain here, so agreement is not a measure of either engine.
- **Timing** (per clip, Apple M-series, MPS, service already warm): AIGVDet median 4.7 s (max 8.0 s), DeMamba median 0.26 s (max 3.5 s), Layer 1 median 0.34 s. Well inside the 90 s limit.

## Ruling after this run (2 Nov 2026)

**Ruling (2 Nov 2026, by the project driver, made AFTER seeing the 1 Nov sanity run; not pre-registered):** DeMamba is built but **disabled by default** (`DEMAMBA_ENABLED=1` turns it on). Reasons: it flagged 13 of 50 real clips (26%) and scored the real-face demo clip 0.9987, so a DETECTED from it carries almost no information; and its only available checkpoint is an unverified third-party fine-tune. While disabled it has no verdict row and the engine-status panel lists it as "Disabled by default" with that reason. No threshold was changed.

The original recommendation in this document was to keep both enabled, because neither engine met the written 'degenerate' criterion (almost everything DETECTED or almost everything NOT_DETECTED). The ruling above overrides that, for the reasons given, and was made after the results were seen. AIGVDet stays enabled. Thresholds are the authors' / uploader's defaults and were not touched.

**Owner decision (3 Nov 2026, reverses the 2 Nov ruling above):** DeMamba is now **ON by default** (`DEMAMBA_ENABLED=0` turns it off). The owner made this after seeing the numbers. The earlier reasons are unchanged and stay on its card: it flagged 13 of 50 real clips (26%) and scored the real-face demo clip 0.9987, and its only checkpoint is an unverified third-party fine-tune. Headline logic was not changed; with DeMamba on, the demo clips' headlines are listed in `docs/demo-day-checklist.md` (run: `docs/engines-demo-clips-demamba-on-2026-11-06.json`).
