# Port status: HayreBuilds/sentinel

This folder is a reference copy, imported with `git subtree add` (no squash) from `HayreBuilds/sentinel` `main`, MIT. Do not run `npm install` or start servers here. TraceFrame does not build or run it.

**Status terms:** *ported* means the behaviour moved across largely as it was. *Rewritten* means the idea was kept and the code was written new for TraceFrame. *Skipped* means nothing was taken.

## Backend

| File | Status | What happened and why |
|---|---|---|
| `backend/src/services/nvidia.ts`: `detectSyntheticVideo` | Rewritten | Now `server/src/nvidia-svd.js`, opt-in per upload. His REST path and `{input: base64}` payload do not match NVIDIA's API, which is bidirectional gRPC with the file streamed in chunks. |
| `backend/src/services/nvidia.ts`: `chat` | Rewritten | Now `NvidiaSummaryProvider` in `server/src/news-summary.js`, using the same `integrate.api.nvidia.com/v1/chat/completions` endpoint. |
| `backend/src/services/nvidia.ts`: `synthesizeDetectionResults` | Rewritten | Now `server/src/analyst-summary.js`. His free-text prompt asked for a "definitive" verdict and a 0-100 confidence; the new one returns validated JSON with no number. |
| `backend/src/services/nvidia.ts`: `analyzeFrameArtifacts` | Skipped | The vision call only ever received the fake "frame" (see the defects below). A real frame-vision engine would be new work and has no validation behind it. Future work. |
| `backend/src/services/nvidia.ts`: `transcribeAudio` (Parakeet ASR) | Skipped | Whisper already covers transcription, locally. |
| `backend/src/services/nvidia.ts`: `checkContentSafety` | Skipped | Not trivial to do honestly: its output format is unverified without a key, it would send the transcript to NVIDIA, and it answers a different question (harmful content, not manipulation). It was never called in his code either. |
| `backend/src/routes/analyze.ts`: video route | Rewritten | TraceFrame's existing upload and job pipeline does this job; only the detector and synthesis ideas moved across. |
| `backend/src/routes/analyze.ts`: image route | Skipped | TraceFrame is a video platform. Logged as future work. |
| `backend/src/routes/analyze.ts`: in-memory report store, `GET` routes | Skipped | TraceFrame stores jobs in MongoDB. |
| `backend/src/routes/report.ts` | Skipped | A placeholder that returns a message. TraceFrame already has PDF and JSON reports. |
| `backend/src/index.ts` | Skipped | Server scaffolding; TraceFrame has its own. Its `helmet` and `express-rate-limit` use is a real idea: rate limiting is a known TraceFrame gap, logged as future work below. |
| `backend/src/middleware/auth.ts` | Skipped | Never mounted, and it only checks that a key exists. |
| `backend/src/middleware/frameRateLimit.ts` | Skipped | An empty pass-through. |
| `backend/src/middleware/logger.ts` | Skipped | Never mounted. |
| `backend/package.json`, `backend/tsconfig.json` | Skipped | Build configuration for code that is not run. |

## Frontend

| File | Status | What happened and why |
|---|---|---|
| `frontend/src/App.tsx` | Skipped | Router and shell. TraceFrame's UI is more complete. |
| `frontend/src/pages/AnalyzePage.tsx` | Skipped | TraceFrame's upload and results pages cover this. |
| `frontend/src/pages/DashboardPage.tsx` | Skipped | It counts reports as "Authentic" or "Synthetic". The one worthwhile idea is listed below. |
| `frontend/src/components/Button.tsx` | Skipped | TraceFrame has its own design system. |
| `frontend/src/hooks/useNvidia.ts` | Skipped | Generic wrapper; not needed. |
| `frontend/src/hooks/useDeepfakeDetection.ts` | Skipped | Posts to `/api/detect/deepfake`, a route that does not exist. |
| `frontend/src/lib/utils.ts` | Skipped | Small helpers TraceFrame does not need. |
| `frontend/src/lib/video-frames.ts` | Skipped | A stub that returns an empty array. |
| `frontend/src/index.css`, `tailwind.config.js`, `postcss.config.js` | Skipped | His Tailwind styling. TraceFrame has its own compiled design CSS. |
| `frontend/src/main.tsx`, `index.html`, `vite.config.ts`, `package.json`, `tsconfig.json`, `tsconfig.node.json` | Skipped | Build scaffolding. |

## Repo files

| File | Status | What happened and why |
|---|---|---|
| `LICENSE` | Kept here | Required by the MIT licence. Credited in the top-level `NOTICE`. |
| `README.md` | Kept here | Reference only. Several of its claims do not match the code (see below). |
| `.env.example`, `.gitignore` | Kept here | Reference only. `NVIDIA_API_KEY` is the only value TraceFrame shares. |

## Deliberately not ported

These are defects, so they must not come back:

- `report.confidenceScore = Math.floor(60 + Math.random() * 35)`: a random confidence score.
- `simulated_confidence: Math.random()`: a random fallback when the detector fails.
- `synthesis.includes("Synthetic") ? ... : synthesis.includes("Real")`: a verdict taken from string-matching the model's text.
- `base64.slice(0, 50000)`: the first 50,000 characters of the video's base64, sent to a vision model as if it were a frame.
- `.catch(() => "Frame analysis skipped")`, whose text then fed into the synthesis as if it were a signal.

## Claimed in the README, absent in the code

- Routes: `POST /api/analyze/audio`, `POST /api/analyze/text` and `GET /api/report/:id/pdf` do not exist. `GET /api/report/:id` returns only a placeholder message.
- Features: Studio Voice, Background Noise Removal, Active Speaker Detection, embedding matching, reranking, RIVA translation, Magpie TTS and PaliGemma are listed but never called. "14 NVIDIA NIM endpoints" is really 5 wrappers, of which 3 are called.
- "PDF reports suitable for legal proceedings": no PDF is generated.

## Not part of this port

The C2PA and container-metadata engines are absent from TraceFrame on purpose. The owner removed them before this integration (`5b0df97`), and there is nothing to restore. Sentinel never had either.

## Ideas worth borrowing (none implemented, because neither is small)

1. A **reports history page** (his Dashboard). TraceFrame has no way back to an earlier analysis in the UI. It would need a list endpoint and a router, and should list outcomes per engine rather than his Authentic/Synthetic counts.
2. **Rate limiting on the API** (`express-rate-limit` in his `index.ts`). This is a known TraceFrame gap, and it matters more now that a request can spend NVIDIA credits. It deserves its own change and tests.

## Future work

- Image analysis route: out of scope for a video platform.
- A real frame-based vision engine: would need validation before it could count as an engine.
