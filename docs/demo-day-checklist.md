# Demo-day checklist (run top to bottom)

## 1. Physical
- [ ] Mac on AC power, lid open, brightness full, Do Not Disturb on (notifications off).
- [ ] Quit every other heavy app (browsers with many tabs, IDEs, video calls). The engines and the local model need the memory.
- [ ] In a spare terminal tab: `caffeinate -dimsu` (leave it running).

## 2. Stop anything already running
A running API ignores new flags, so a stale stack silently runs the wrong mode.
- [ ] Ctrl-C the old `npm run demo*` terminal. Then `pgrep -fl "src/index.js|vite|uvicorn|ollama"` must print nothing relevant; `pkill` the leftovers.

## 2b. Empty the old jobs (optional)
- [ ] With the stack stopped: `npm run demo:reset`, check what it lists, type `y`. Everything is moved to `~/traceframe-backups/<timestamp>/` first. It refuses to run while the API is up.

## 3. Start one stack (from the repo root)
| Mode | Command | Use when |
|---|---|---|
| Engines only | `npm run demo` | Default. No AI summary button. Safest. |
| + stub AI | `npm run demo:ai` | To show the summary buttons without a model. The text is labelled STUB. |
| + local model | `npm run demo:ai:local` | To show real AI summaries, fully on this Mac (Ollama, `qwen2.5:7b-instruct`). Needs the model pulled and about 5 GB free memory. |
| + NVIDIA chat | `npm run demo:ai:nvidia` | To use Nemotron for the analyst summary. Needs section 3b. It sends the transcript to NVIDIA, and only for uploads whose NVIDIA box was ticked. The headline summary stays off. Rehearse it first. |

The AI modes turn on both the headline summary and the **AI analyst summary**. `demo:ai:claude` also exists and needs `ANTHROPIC_API_KEY`. DeMamba is on in every mode (default since 3 Nov 2026); `DEMAMBA_ENABLED=0` turns it off.

## 3b. NVIDIA key (optional; skip for the safest demo)
Demonstration only, under NVIDIA's trial terms: no uploads of faces, no publishing of results, no real-world deployment. With no key there is no checkbox, the NVIDIA row says "needs NVIDIA_API_KEY", and nothing is uploaded.
- [ ] Stop any running stack first (section 2): a running API does not pick up a new key.
- [ ] In one Terminal window: `export NVIDIA_API_KEY=...`, then start the stack **in that same window**. A key exported in another window is not seen. Never put the key in a command you share, a screenshot or a commit.
- [ ] Upload screen: the box "Also analyse with NVIDIA's hosted detector" must be there and **unticked**.
- [ ] Rehearse once with `3_tts_no_face.mp4`, box ticked. This engine has not yet been run against NVIDIA's real service, so its first live call should not be in front of an audience.

**The box is per upload and starts unticked.** Unticked sends nothing: the row says "Not requested for this upload". Ticked sends that one video, without audio, and the audit panel says "Sent to NVIDIA: yes, at <time>".

**Do not tick it for:**
- **Clip 1 or clip 2**, or anything else showing a face.
- Anything with personal or confidential information, or a person who has not agreed.
- Anything you do not have the rights to upload.
- Real casework, or any video whose result you mean to publish.

**Clip 3 is fine to tick** (no people, and its audio is removed before upload). Do not publish its score.

## 4. News cache
- [ ] `npm run warm-news` (about a minute, one request per 6 s). Expect one line per query: `ok` with a provider and article count, `empty` for the nonsense query (a real "no matching articles"), or `FAILED`. Re-run once if something FAILED. Cached answers are served for 7 days; an old one is labelled "cached N days ago".
- [ ] Do not rely on live news during the demo; the cache is what you show. On the results page the **News context** button opens the headlines in a window; **Summarise with AI** sits below the divider there (only in the AI modes).

## 5. Preflight
- [ ] `npm run preflight` must end **READY** with 0 failing. Expected: DeMamba shows live (it is on by default; "disabled (expected)" appears only with `DEMAMBA_ENABLED=0`); the "AI summary" and "AI analyst summary" lines match the mode you started (OFF, stub, or ollama with `reachable yes`); the NVIDIA engine shows "no key (expected)" and the "NVIDIA hosted detector" line says nothing is uploaded. If you did section 3b, it shows OK and says "opt-in per upload".
- [ ] NOT READY: read the first failing line, fix or restart that service once, re-run. If still failing, use the recording (section 7).

## 6. The three clips (Upload page, clips in `demo-clips/`; run `npm run demo:clips` if the folder is empty)
Headlines below are from the 6 Nov run with DeMamba on (`docs/engines-demo-clips-demamba-on-2026-11-06.json`); times are from the 2 Nov run on this Mac. Source: `docs/engines-demo-clips-final-2026-11-02.json`. "Whisper" is context only (no verdict). C2PA and container metadata appear in that source file but were removed from the platform afterwards. Each clip also has an NVIDIA row showing INCONCLUSIVE ("needs NVIDIA_API_KEY" with no key, "Not requested for this upload" with a key and the box unticked), which does not change the headline.

**1_real_face.mp4 (~14 s)**: headline "Signals detected in one domain (full-scene visual); Layer 1, four DeepFakeBench models, AASIST synthetic-speech detector and SyncNet audio-visual synchrony did not detect". That one domain is DeMamba DETECTED on a real clip (0.9987), a known false alarm. (With DeMamba off: "No signals detected by the engines that ran (uncalibrated)".)
| Engine | Verdict |
|---|---|
| Layer 1 | NOT_DETECTED |
| AIGVDet | INCONCLUSIVE (marginal) |
| DeepFakeBench Xception / EfficientNet-B4 / UCF / SPSL | NOT_DETECTED x4 |
| AASIST | NOT_DETECTED |
| SyncNet | NOT_DETECTED |

**2_deepfake_face.webm (~22 s)**: headline "Signals detected in three domains (full-scene visual, face-visual, audio); Layer 1 and one DeepFakeBench model did not detect — see disagreement notice". (DeMamba off: "two domains (face-visual, audio)".)
| Engine | Verdict |
|---|---|
| Layer 1 | NOT_DETECTED |
| AIGVDet | INCONCLUSIVE (marginal) |
| DeepFakeBench Xception / UCF / SPSL | DETECTED |
| DeepFakeBench EfficientNet-B4 | NOT_DETECTED |
| AASIST | DETECTED |
| SyncNet | INCONCLUSIVE |

**3_tts_no_face.mp4 (~4 s)**: headline "Signals detected in two domains (full-scene visual, audio); Layer 1 and AIGVDet did not detect — see disagreement notice". (DeMamba off: "one domain (audio)".)
| Engine | Verdict |
|---|---|
| Layer 1 | NOT_DETECTED |
| AIGVDet | NOT_DETECTED |
| DeepFakeBench x4 | INCONCLUSIVE (no face) |
| AASIST | DETECTED |
| SyncNet | INCONCLUSIVE |

If a headline or verdict differs from this table, say so plainly: the engines are uncalibrated and the table is one earlier run, not a promise.

## 7. Fallback: the recorded sample
- Home page, upload slide, button **"Recorded sample (saved real engine output)"**. It loads `client/src/samples/recorded-sample.json` (a saved real run of clip 2) and is labelled "Recorded sample, not a live analysis".
- Say: "This is the saved output of a real run of the same engines on our test clip, recorded earlier. I'm showing it because the live run isn't available right now."

## 8. If a clip stalls
- Say: "The engines run as separate services and one can take longer on a cold start; I'll give it a moment."
- Wait up to **60 seconds** after the loading page starts (clip 2 normally takes about 22 s). Engines have their own time limits, so a slow engine becomes INCONCLUSIVE rather than hanging.
- Still loading at 60 s: switch to the recorded sample (section 7), and do not restart services in front of the audience.

## 9. What NOT to claim
- No accuracy, detection-rate or reliability figure for the platform. Nothing here is calibrated or benchmarked end to end.
- No "real" or "fake" statement about any clip in your own voice. The platform reports what each engine found; NOT_DETECTED is not evidence of authenticity.
- The AI analyst summary is an AI model's written reading of the results: not a detector, no measured accuracy, can differ between runs. Attribute it ("the AI summary reads this as..."). Do not say its "likely authentic" clears a clip.
- Do not publish or quote a score from the NVIDIA engine.
- NVIDIA's "85.64%" is NVIDIA's own figure on its internal benchmark. Do not quote it as this platform's accuracy.
- The four DeepFakeBench models are one family (same training data): agreement among them is not independent corroboration.
- News headlines and the headline AI summary are context only. That summary may summarise but never judges, can be wrong, and is not part of the forensic record or the report.
- Layer 1 NOT_DETECTED is weak evidence on closed-source generators. DeMamba is on and flags about a quarter of real clips, including our real demo clip; say so before it is asked (demo-script Q&A: "Why does a real video get a DeMamba DETECTED?").
