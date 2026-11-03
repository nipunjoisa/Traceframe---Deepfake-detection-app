# Demo-day checklist (run top to bottom)

## 1. Physical
- [ ] Mac on AC power, lid open, brightness full, Do Not Disturb on (notifications off).
- [ ] Quit every other heavy app (browsers with many tabs, IDEs, video calls). The engines and the local model need the memory.
- [ ] In a spare terminal tab: `caffeinate -dimsu` (leave it running).

## 2. Stop anything already running
A running API ignores new flags, so a stale stack silently runs the wrong mode.
- [ ] Ctrl-C the old `npm run demo*` terminal. Then `pgrep -fl "src/index.js|vite|uvicorn|ollama"` must print nothing relevant; `pkill` the leftovers.

## 3. Start one stack (from the repo root)
| Mode | Command | Use when |
|---|---|---|
| Engines only | `npm run demo` | Default. No AI summary button. Safest. |
| + stub summary | `npm run demo:ai` | To show the summary button without a model. The text is labelled "STUB: canned text, not a real summary". |
| + local model | `npm run demo:ai:local` | To show a real AI summary of headlines, fully on this Mac (Ollama, `qwen2.5:7b-instruct`). Needs the model pulled and about 5 GB free memory. |

DeMamba stays off in all three modes (`DEMAMBA_ENABLED` unset).

## 4. News cache
- [ ] `npm run warm-news` (about a minute, one request per 6 s). Expect one line per query: `ok` with a provider and article count, `empty` for the nonsense query (a real "no matching articles"), or `FAILED`. Re-run once if something FAILED. Cached answers are served for 7 days; an old one is labelled "cached N days ago".
- [ ] Do not rely on live news during the demo; the cache is what you show. On the results page the **News context** button opens the headlines in a window; **Summarise with AI** sits below the divider there (only in the AI modes).

## 5. Preflight
- [ ] `npm run preflight` must end **READY** with 0 failing. Expected: DeMamba "disabled (expected)"; the "AI summary" line matches the mode you started (OFF, stub, or ollama with `reachable yes`).
- [ ] NOT READY: read the first failing line, fix or restart that service once, re-run. If still failing, use the recording (section 7).

## 6. The three clips (Upload page, clips in `demo-clips/`; run `npm run demo:clips` if the folder is empty)
Times are from the 2 Nov run on this Mac. Source: `docs/engines-demo-clips-final-2026-11-02.json`. "Whisper" is context only (no verdict). C2PA and container metadata appear in that source file but were removed from the platform afterwards.

**1_real_face.mp4 (~14 s)**: headline "No signals detected by the engines that ran (uncalibrated)".
| Engine | Verdict |
|---|---|
| Layer 1 | NOT_DETECTED |
| AIGVDet | INCONCLUSIVE (marginal) |
| DeepFakeBench Xception / EfficientNet-B4 / UCF / SPSL | NOT_DETECTED x4 |
| AASIST | NOT_DETECTED |
| SyncNet | NOT_DETECTED |

**2_deepfake_face.webm (~22 s)**: headline "Signals detected in two domains (face-visual, audio); Layer 1 and one DeepFakeBench model did not detect — see disagreement notice".
| Engine | Verdict |
|---|---|
| Layer 1 | NOT_DETECTED |
| AIGVDet | INCONCLUSIVE (marginal) |
| DeepFakeBench Xception / UCF / SPSL | DETECTED |
| DeepFakeBench EfficientNet-B4 | NOT_DETECTED |
| AASIST | DETECTED |
| SyncNet | INCONCLUSIVE |

**3_tts_no_face.mp4 (~4 s)**: headline "Signals detected in one domain (audio); Layer 1 and AIGVDet did not detect".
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
- No "real" or "fake" statement about any clip. The platform reports what each engine found; NOT_DETECTED is not evidence of authenticity.
- The four DeepFakeBench models are one family (same training data): agreement among them is not independent corroboration.
- News headlines and the AI summary are context only. The summary may summarise but never judges, can be wrong, and is not part of the forensic record or the report.
- Layer 1 NOT_DETECTED is weak evidence on closed-source generators. DeMamba is built but off; do not say it is running.
