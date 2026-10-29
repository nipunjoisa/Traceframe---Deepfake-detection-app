> **Note (2026-10-30):** this script predates the new UI and Layer 1. Panel names (signal meter, engine cards) have changed; see README "The front end" and the Layer 1 section. Clip 2 now shows Layer 1 NOT_DETECTED while DeepFakeBench and AASIST DETECT: use it to demonstrate disagreement and why Layer 1 is weak evidence.

# TraceFrame demo script (8 minutes)

**Before you present:** run `npm run demo`, then `npm run preflight` (it must print **READY**). Have the three clips from `npm run demo:clips` ready in `demo-clips/`. Each analysis takes about 15–20 s once the services are warm. To show news search, run the query below once beforehand so GDELT's answer is cached; GDELT rate-limits heavily.

The numbers below are the actual outputs from rehearsal runs on an Apple M5 CPU. Nothing has been tuned. If a number differs slightly on the day, report what the screen shows.

**Safety net:** if a model service is down on the day, click **▶ Play recorded sample** under the upload box. It replays the saved output of a real run on clip 2, and every panel carries an orange **Recorded sample** label. Say out loud that it is a recording, not a live run.

---

## 0:00–1:00 · What Layer 2 is

- Open http://localhost:5173. The hero shows the **live engine count** ("3 of 6 engines live now"), taken from health checks, and the unfinished modules tagged **Planned**.
- "Layer 2 is an orchestrator, not a detector. It sends a video to independent engines and shows each one's result separately. There is never one fused score and never a REAL/FAKE label."
- Point at the **Engine status** panel (from live health checks; it refreshes every 30 s): DeepfakeBench, AASIST and Whisper are **Live** (green). Layer 1, SyncNet and C2PA are **Awaiting model/SDK** with a Planned tag. Be explicit that Layer 1 has no trained checkpoint yet.

## 1:00–3:00 · Clip 1: real face, real speech (`1_real_face.mp4`)

*Source: 2016-03-12 White House weekly address, Wikimedia Commons, public domain.*

Drag it onto the upload box, optionally with the news query `Nancy Reagan`, and click **Analyse video**. While it runs, point at the **Live pipeline**: each engine tile moves from Queued to Running to Done (or Unavailable) as the real job progresses. The page polls the job and nothing is animated on a timer. What it should show:

- **Signal meter:** 0 flagged · 2 not flagged · 3 inconclusive/unavailable, straight from the report's counts.
- **Sampled frames:** the face frames DeepfakeBench actually scored, each with its own per-frame score (all low, 0.005–0.15).
- **Waveform:** extracted with FFmpeg from the upload, with Whisper's transcript segments shaded.

- **Summary line:** "Insufficient engine coverage to assess". Explain why: 3 of the 5 detection engines cannot run yet, and the platform says so rather than implying the video is clean.
- **Face forensics → DeepfakeBench:** NOT_DETECTED, UNCALIBRATED. Mean fake probability ≈ 0.04, per-frame range 0.005–0.15, face found in 26 of 32 sampled frames.
- **Audio forensics → AASIST:** NOT_DETECTED, UNCALIBRATED (bona fide scored higher).
- **Context → Whisper:** TRANSCRIBED. "Hello everybody. This past week we lost an American icon… former first lady Nancy Reagan…". It is informational and never a detection.
- **Layer 1 (frozen `layer1_v1`):** NOT_DETECTED, UNCALIBRATED, with its limitations on the card. Say it plainly: a Layer 1 NOT_DETECTED is weak evidence; on commercial generators it is at chance.
- **Open-set card:** *RAW SCORE ONLY, NOT INTERPRETED*. The unseen-content score tracks dataset identity, not generator novelty, so it is shown for transparency and is not evidence of an unseen generator.
- Point at the standing note: **NOT_DETECTED is not evidence of authenticity.**

## 3:00–5:00 · Clip 2: known face deepfake (`2_deepfake_face.webm`)

*Source: RepresentUs "Putin" ad (2020), Wikimedia Commons, CC BY 3.0. Its makers disclose that the footage is not real.*

What it should show:

- **Signal meter:** 2 flagged · 0 not flagged · 3 inconclusive/unavailable.
- **Sampled frames:** 24 face frames, most with red per-frame scores above 0.5. This is the strongest visual of the demo.
- **DeepfakeBench:** DETECTED, UNCALIBRATED. Mean fake probability ≈ 0.72, per-frame range 0.29–0.96, 22 of 24 face frames above 0.5.
- **AASIST:** DETECTED (raw score ≈ 1.0). Say plainly that the source does not tell us whether the voice is synthetic, so this result cannot be checked.
- **Summary line:** still "Insufficient engine coverage to assess", and the coverage note says "2 engine(s) nevertheless reported DETECTED (Face, Audio)". The signal is visible, but coverage is still too low to assess the video.
- Point at the **UNCALIBRATED** badges and cautions, and the validation note "Trained on FaceForensics++; real-world video is outside the validated range."
- Honest caveat: in testing, the same detector **missed** a second RepresentUs deepfake ("Kim Jong-Un"; mean 0.20, NOT_DETECTED). FF++-trained detectors generalise poorly, which is why NOT_DETECTED never means authentic.

## 5:00–6:30 · Clip 3: synthetic speech, no face (`3_tts_no_face.mp4`)

*Source: generated locally with macOS text-to-speech over a plain background.*

- **Pipeline / frames:** DeepfakeBench runs but finds no face, so the frame strip shows evenly spaced frames labelled "not scored".

What it should show:

- **AASIST:** DETECTED, raw score 1.0, UNCALIBRATED, with "Validated only on ASVspoof2019 LA; real-world audio is outside the validated range."
- **DeepfakeBench:** INCONCLUSIVE / OUT_OF_VALIDATED_RANGE: "a face was found in only 0 of 32 sampled frames". The engine refuses to guess.
- **Whisper:** the full transcript with timestamps.
- Honest caveat: AASIST also scored a real 1961 JFK recording as spoof-leaning (0.57, reported INCONCLUSIVE as a low-confidence read). Out-of-domain audio produces false positives.

## 6:30–7:30 · The report

- Download the **PDF** and the **JSON** for clip 2. Show that findings are itemized by domain → technique → engine, with engine version, outcome, raw score and calibration on every line. The audit section (SHA-256 computed at ingestion, metadata) is marked "not a forensic signal".
- If engines disagree within a domain, a note appears: "Engines disagree in this domain: see both results".

## 7:30–8:00 · Limitations and next steps

- No Layer 1 checkpoint, no calibration mappings, SyncNet/C2PA not integrated, claim adjudication is a placeholder (always UNVERIFIABLE), no auth and single user.
- Next: freeze Layer 1, then calibrate each engine on held-out data. Only after that may the summary say "No signals detected within validated ranges".

---

### If something goes wrong live

- **Engine shows *Adapter ready, service offline*.** The analysis still completes and that engine is INCONCLUSIVE with the reason. Say so; that behaviour is the point of the design.
- **News search shows RATE_LIMITED.** That is GDELT throttling. The UI says so, and nothing is invented.
- **Restart everything:** Ctrl+C the demo terminal, `npm run demo`, `npm run preflight`.
