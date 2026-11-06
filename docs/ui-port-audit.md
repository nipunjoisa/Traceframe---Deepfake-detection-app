> Whisper was later removed from the project by the owner (completed 6 Nov 2026).

# UI port audit: what the first React client showed or did that the Flask-design port did not

Method. The previous overnight sessions restored pieces from a supplied list, not from a diff, which is how the
GDELT context panel was lost unnoticed. This audit recovers the client as it stood at commit `63050fb` (the last
commit before the port, `84e398f`), lists every component, every field of the report object it rendered and every
user action it offered, and checks each against the current client (`client/src/`). There is no `client/src/old/`
directory in the history; the "old client" is that commit's `client/src/` (App, components/Upload, Status, Results,
ResultsView, Media, common, theme.css).

Outcome: 17 behaviours in the old client had no counterpart. 10 were restored in this session; 7 were left out on
purpose (reasons below).

## Components and behaviours

| # | Old client (63050fb) | Current client before this audit | Decision |
|---|---|---|---|
| 1 | `SummaryBanner`: summary line **and `summary.coverage_note`** | summary line only; the coverage note (counts, "not applicable" explanation, "N of M uncalibrated") never shown | **Restored** (results sidebar) |
| 2 | `SignalMeter`: bar and counts of flagged / not flagged / inconclusive | absent | **Left out on purpose**: a tally bar invites reading engine counts as a vote, and four DeepFakeBench engines share a training set. The counts remain in the coverage note as plain text. |
| 3 | `OpenSetCard` | present (`OpenSetCard`) | no change |
| 4 | `FrameStrip`, `Waveform` (+ Whisper segments shaded) | present, collapsed by default | no change |
| 5 | `FindingGroups`: domain, then technique sub-headings, then engine cards | domain groups; technique shown on each row | Technique sub-headings **left out** (technique is on every row; one-line rows would double the headings) |
| 6 | Engine card `ScoreBar` (bar for the raw or calibrated score) | text "Raw engine output 0.98: ..." | **Left out on purpose**: a bar of an uncalibrated score reads as a probability |
| 7 | Engine card chips: Uncalibrated, Placeholder, "First Ns only", "Out of validated range", "Context, not a detection" | `uncalibrated` tag on the row; the rest are in the note text (the analysed-window and validated-range sentences are appended to `notes`) | Chips **left out** (information is in the notes); no data lost |
| 8 | Engine card `Evidence (n)` expander: every evidence metric and value (logit, frames scored, thresholds, per-engine numbers) | **absent**: evidence was only visible in JSON/PDF | **Restored** (row expander "Evidence reported by this engine") |
| 9 | Engine card meta line: `Version`, `Calibration` | only in the audit panel | **Restored** (row expander) |
| 10 | `TranscriptPanel`: full text, language, language probability, every segment with times | transcript text only | **Restored** (language, probability, segment list in the Whisper row) |
| 11 | `ContextPanel`: query, status, source and retrieval time, errors, article links, **claim adjudication verdict with Placeholder and Planned chips** | rebuilt in session 4 (articles, status, source, errors, standing note); adjudication line missing | **Restored** adjudication line, labelled a placeholder |
| 12 | `SkippedList`: structurally inapplicable engines with reasons | listed inside Run status | no change |
| 13 | `DiagnosticsPanel`: media diagnostics with Placeholder chip | absent | **Restored** (compact list under the news panel) |
| 14 | `AuditPanel` (basic) | present and richer (hashes, encoder build, versions, timing) | no change |
| 15 | `ReportDownloads` (PDF, JSON) | present | no change |
| 16 | `RecordedBanner`: "Recorded sample, not a live analysis ... recorded at ... (clip: ...)" | eyebrow "Report · recorded sample" only; date and clip lost | **Restored** |
| 17 | `Hero` stats and the live **Engine status panel** (health checks, per-engine state and detail, refresh every 30 s, manual Refresh) | absent from the UI (the API route `/api/v1/engines` still existed) | **Restored** as a compact expander on the upload screen: "N of M engines live" and the per-engine list, refreshed every 30 s. The manual Refresh button and the big stats strip are left out. |
| 18 | "Planned" chips row (Layer 1, open-set, attribution, calibration, adjudication) | absent | **Left out on purpose**: stale; Layer 1, open-set, C2PA and SyncNet are now real. Adjudication is labelled a placeholder where it appears. |
| 19 | Footer: "Academic research prototype · Results are not legal or scientific proof of authenticity · No fused verdict" | only the results-page standing note | **Restored** on the upload screen |

## User actions

| Old action | Current |
|---|---|
| Upload by drop or click; client-side size check; file name and size shown | present (drop zone, preview video); size and extension checks present |
| Optional GDELT query (250 chars) | present |
| Play recorded sample | present |
| Audio-window hint ("first N s of longer videos") | **Restored** (drop-zone hint, from `/api/v1/limits`) |
| Refresh engine status | **Left out** (auto-refresh every 30 s is enough) |
| Download PDF / JSON | present (client PDF and server PDF/JSON) |
| Scroll to Results automatically | n/a (separate results view) |
| Skeleton loaders while analysing | replaced by the live pipeline Loading view |

## Report fields rendered by the old client and where they are now
`summary.line` yes; `summary.coverage_note` now yes; `summary.counts` (meter) only inside the coverage note;
`open_set` yes; `groups[].disagreement` yes (as a notice); `findings[]`: label, engine_id (in audit), status, caution,
placeholder, analysis_window (in notes), applicability, informational, notes, raw_score (text), confidence (only when
calibrated), evidence.items now yes, provenance.engine_version now yes, calibration now yes; `skipped` yes (Run
status); `diagnostics` now yes; `context.*` yes plus adjudication; `audit.*` yes; `standing_note`, `disclaimer` yes.

## Left out, with reasons
Signal meter, ScoreBar, technique sub-headings, per-card chips, Planned chips, manual engine Refresh, hero stats strip.
Two of these (meter, ScoreBar) were removed deliberately because they encourage reading counts or raw scores as a
combined or probabilistic verdict, which this platform exists to prevent.
