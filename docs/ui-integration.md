# UI integration plan

## Source of the design

The brief names `teammate-ui/` (React) as the design source, with a deployed example at `video-upload-27.preview.emergentagent.com`. **Neither was available when this work was done:**

- No `teammate-ui/` directory exists in the repo, its parent folder, or the home directory (searched to depth 5).
- The deployed URL serves only Emergent's "Loading…" preview iframe (`app.emergent.sh/loading-preview`). The app behind it was not running, so no markup, styling or copy could be read.
- `~/Downloads/deepfake-layer2-submission.zip` is the original Python prototype (a single `index.html`), not the React design.

**Decision:** build a new, polished front end in the existing Vite client, in our own visual language (dark forensic theme, glass panels, cyan/violet accents). It is not presented as the teammate's design. Components are small and self-contained, so pieces of `teammate-ui/` can replace them one at a time once the source is shared.

## One app, not two

Everything stays in `client/` (React 19 + Vite 6). We add no new framework and no CSS framework, so there is no Tailwind/shadcn migration on the night before a demo. The Vite dev proxy (`/api`, `/health`) is unchanged.

```
client/src/
  main.jsx            entry: mounts <App/>, exports components for the SSR render check
  App.jsx             page layout: hero → engine status → upload → live pipeline → results
  api.js              fetch helpers: upload, poll, results, engines, limits, waveform, frames
  theme.css           design tokens (colours, radii, shadows, motion) + base, layout and components
  components/
    Hero.jsx          headline, accurate capability copy, live engine count
    EngineStatusPanel.jsx   real /api/v1/engines health checks, auto-refresh
    UploadPanel.jsx   drag-and-drop, real size limit from /api/v1/limits, news query
    Pipeline.jsx      per-engine live state from the job's real progress (queued/running/done/unavailable)
    SummaryBanner.jsx summary line + coverage note
    SignalMeter.jsx   flagged / not flagged / inconclusive counts from summary.counts
    OpenSetCard.jsx   "Yet to be finished" state (or a real FAMILIAR/UNFAMILIAR/UNKNOWN)
    FindingGroups.jsx domain → technique → engine cards, UNCALIBRATED chips, disagreement notes
    FrameStrip.jsx    ffmpeg thumbnails at DeepfakeBench's sampled times, with each frame's real score
    Waveform.jsx      ffmpeg-derived audio peaks, transcript segments overlaid by timestamp
    TranscriptPanel.jsx  timestamped Whisper segments
    ContextPanel.jsx  GDELT results with live/cached/stale labels, adjudication placeholder
    DiagnosticsPanel.jsx, AuditPanel.jsx, SkippedList.jsx, ReportDownloads.jsx
    RecordedBadge.jsx the "Recorded sample" label used everywhere a replay is shown
  samples/
    recorded-sample.json  snapshot of a REAL previous run (see below)
```

## Data: real only

| UI element | Source |
|---|---|
| Engine status / live engine count | `GET /api/v1/engines` (health checks) |
| Upload limit | `GET /api/v1/limits` |
| Pipeline states | new `progress` map on the job, written by the analyzer as each engine settles |
| Findings, summary, signal meter, open-set | `GET /api/v1/analyses/:id/results` (normalized report) |
| Frame strip | new `GET /api/v1/analyses/:id/frames` (times from DeepfakeBench's per-frame output, or evenly spaced if it did not run) and `…/frames/:i.jpg` (ffmpeg thumbnail) |
| Waveform | new `GET /api/v1/analyses/:id/waveform` (ffmpeg decode → peak envelope) |
| Recorded sample | `client/src/samples/recorded-sample.json`, produced by `scripts/record-sample.mjs` from a real completed analysis; always shown with a **Recorded sample** banner and badges |

No component contains hardcoded detections or scores. Placeholder or unfinished modules carry a **Planned** tag.

## Server additions (small)

1. `progress` field on the Analysis document, updated per engine.
2. DeepfakeBench per-frame scores whitelisted into evidence (`evidence.frames`, capped at 32).
3. `frames` and `waveform` endpoints, both computed with ffmpeg from the stored upload.

## Verification

- An SSR render check of every component against real API output.
- Three real uploads: speech clip, silent clip, face video.
- A grep for literal scores and outcomes in `client/src`, outside the recorded sample.
