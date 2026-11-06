> Whisper was later removed from the project by the owner (completed 6 Nov 2026).

# Integrating HayreBuilds/sentinel, 3 Nov 2026 (branch integrate-sentinel)

## Later change: per-upload opt-in

The NVIDIA engine became opt-in per upload after this log was first written; see "Per-upload opt-in" at the end. Earlier sections that say a key alone uploads videos describe the first version.

The C2PA and container-metadata engines were removed on purpose by the owner, and there is nothing to restore.

## Start point

The brief names `layer2-overnight-2026-10-30` at head `8146232`. The local branch was actually three commits later, at `df0b797`.

- `integrate-sentinel` starts from **`5b0df97`**, the owner's commit directly after `8146232`, which removes the C2PA and container-metadata engines and adds the news window.
- Starting at `8146232` would have brought those engines back.
- Starting at `df0b797` would have put `docs/nvidia-svd-survey.md` into this branch's pushed history, although the owner deleted that doc in `df0b797`. The two commits skipped only add and then remove documents.
- On `layer2-overnight-2026-10-30` the uncommitted deletion of `docs/overnight-2026-11-03b.md` no longer shows, because switching branches clears it. The file is in that branch's history.
- `nim-clients/` is untracked and contains sample videos. It is excluded through `.git/info/exclude` only, so nothing about it is committed.

## Item 1: import with history

- `git subtree add --prefix=integrations/sentinel https://github.com/HayreBuilds/sentinel main`, not squashed. Merge commit `f6a2b2b`; his 8 commits keep their author, `Sentinel Dev <dev@sentinel.ai>`.
- A scan of the imported files for API keys found none.
- Kept his `LICENSE`. Added the top-level `NOTICE` and `integrations/sentinel/PORT-STATUS.md`. Nothing was installed or run from that folder.

## Item 2: NVIDIA Synthetic Video Detector as an engine

### What NVIDIA's API turned out to require

Sentinel's `POST /v1/nvidia/synthetic-video-detector` with `{input: base64}` is not NVIDIA's API. No HTTP endpoint is documented for this model.

| Topic | What the sources say | Source |
|---|---|---|
| Transport | "uses gRPC APIs"; bidirectional stream `nvidia.maxine.syntheticvideodetector.v1` | Model API page; client `docs/v1.md`; proto |
| Target | `grpc.nvcf.nvidia.com:443`, TLS | API page, `docs/v1.md` |
| Auth | gRPC metadata `authorization: Bearer <key>` and `function-id: <id>` | Client `utils.py` `create_request_metadata` |
| Function id | `847b6e53-0133-452d-ab85-d7acf3ace723` | API page (example command; `nvcfFunctionId`) |
| Upload | One file per call, in chunks; the client uses 1 MiB | Proto; `scripts/v1/constants.py` |
| Hosted input | MP4 with H.264, audio optional, no variable frame rate | `docs/v1.md` |
| Size and length limits | **None documented.** The adapter's 100 MB and 300 s are TraceFrame's own, labelled so, and configurable | `basic-inference.html`, `overview.html` |
| Response | Stream of `clip_result {index, logit}` and `keepalive`, then `final_result {logit, probability, csv_data, total_clips}` | Proto |
| Threshold | "The default classification threshold is **0.3**", described as conservative; 0.5 is described as balanced | `docs/v1.md`; `scripts/v1/constants.py` |
| Rate limits | "Up to 40 rpm", "10,000 requests per day" | API page data |

Sources, read 3 Nov 2026:
- https://build.nvidia.com/nvidia/synthetic-video-detector/api and `/modelcard` (the text is in the page's embedded data; WebFetch sees only the shell, so these were read with curl)
- https://docs.nvidia.com/nim/maxine/synthetic-video-detector/latest/basic-inference.html and `overview.html`. These describe the self-hosted NIM, whose wider container list does not apply to the hosted v1 API
- https://github.com/NVIDIA-Maxine/nim-clients, commit `d02b7d5`, `synthetic-video-detector/`
- API trial terms PDF, SHA-256 `afd5df03…8b30`
- https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-software-and-model-evaluation-license/

### Decisions

- **Threshold:** NVIDIA's documented default of 0.3, compared the way its client does (`probability > 0.3`). It is a constant, not tuned on any clip.
- **Margin gate:** every uncalibrated engine here goes through the platform's margin gate, so this one does too. Margin is the distance from 0.3 as a share of the distance to that side's limit. With the gate at 0.2, probabilities from 0.24 to 0.44 report INCONCLUSIVE (marginal), and the card says so.
- **Audio is never uploaded.** NVIDIA's docs say it is unused, so the adapter removes it. Compliant video is copied without re-encoding.
- **Other input is re-encoded** to constant-frame-rate H.264 MP4, with a warning on the card, because NVIDIA warns re-encoding may reduce accuracy. Clip 2 (VP9 WebM) needs this.
- **Consistency checks:** proto3 turns a missing number into 0, so a result is accepted only if `total_clips >= 1` and `probability` matches `expit(logit)` within 0.01.
- **No key:** INCONCLUSIVE with `reason=not_configured`, and left out of the coverage counts, so the headline and coverage note are the same as without the engine. The status panel reads "Not configured (needs NVIDIA_API_KEY)".
- **With a key:** the status panel reads "Key set, not health-checked", because a real probe would upload a video. It is left out of "N of M engines live (health-checked)" for the same reason.
- **Domain:** `FullScene`, technique `Frequency`, id `fullscene.frequency.nvidia_svd`. Its own training-data family.

### Terms the owner should know about

The owner has decided to build this engine. These points still apply when a key is set, and they are on the card:

- **Uploads may be kept and used.** Trial terms s3.3(iv): NVIDIA collects "User Content and Generated Content to improve NVIDIA products and services, including AI models". The API page says input and output "will be recorded". The model card answers "Yes" to whether user-interaction data was used to train the model.
- **Faces.** The API page says "Please do not upload any confidential information or personal data (such as voices or faces of people)", and trial terms s2.6(a) and s4.3 say similar. Removing audio deals with voices but not faces. Demo clips 1 and 2 show identifiable people; clip 3 does not.
- **Publishing results.** Evaluation License s2.13 restricts disclosing "any evaluation or test results" without NVIDIA's prior written consent. s1.1 limits use to internal test and evaluation, not production. Whether this reaches hosted-only use, or a thesis or examiner demo, is unclear. This is a project reading, not legal advice.

### Tests

`server/test/nvidia-svd.test.js` runs a real local gRPC server on NVIDIA's proto, covering success, errors, timeout, malformed responses, no key, too long, oversize, re-encoding and audio removal. The live check is skipped because `NVIDIA_API_KEY` is not in the environment; **the hosted API has never been called from this code.**

## Item 3: AI analyst summary

- New: `server/src/analyst-summary.js`, `client/src/AnalystSummary.jsx`, and `POST /api/v1/analyses/:id/analyst-summary`. The route takes nothing from the client; its input comes from the stored report.
- **Off by default** (`ANALYST_ENABLED`), like the headline summary, so plain `npm run demo` is unchanged. `npm run demo:ai*` turns it on. `ANALYST_AUTO=1` generates it when a report opens.
- **Providers:** the existing `makeProvider` interface, plus a new `NvidiaSummaryProvider` (`integrate.api.nvidia.com/v1/chat/completions`, default model `nvidia/nemotron-3-ultra-550b-a55b`, confirmed on its build.nvidia.com page). The stub is built from the real outcomes and passes the same validator. **The NVIDIA provider has been tested with a mocked HTTP client only.**
- **Validator**, beyond the requested schema:
  - `overall` must be possible given the outcomes: no `likely_authentic` while any engine reports DETECTED or when none reports NOT_DETECTED, and no `likely_manipulated` with no DETECTED. A transcript cannot talk its way past this, because it runs on the real outcomes rather than on the model's reasoning.
  - A reason may not contradict its engine's outcome.
  - Decimals in the text must be real raw scores.
  - The transcript engine and engines that never ran cannot be cited.
  - Disagreement must be described when it exists and not invented when it does not.
- **A rejected response's text is never returned by the API,** not even in the audit block. The headline summary keeps it in its audit record; this one does not.
- **Placement:** below the engine rows, because the footer says "from the engine results above". It is on the screen and in the client PDF if generated. It is not in the server's JSON and PDF, because it is not stored or reproducible.
- **Wording changed:** the report disclaimer and home-page line no longer say "No fused verdict", which is no longer accurate when this section is on. They still say there is no combined score, which remains true. The recorded sample keeps its old text as a snapshot.

## Item 4: everything else in his repo

Decisions and reasons are in `integrations/sentinel/PORT-STATUS.md`.

- Parakeet ASR: skipped, Whisper covers it.
- Content safety: skipped. It is not trivial to do honestly: its output format is unverified without a key, it would send the transcript to NVIDIA, and it answers a different question.
- Image route: future work.
- Audio, text and PDF routes: logged as claimed in the README and absent in the code.
- His UI: not ported. Two ideas are logged (reports history, API rate limiting); neither is small, so neither was built.
- Random confidence, `Math.random` fallback, string-match verdict and 50,000-character fake frame: not ported.

## Item 5: docs

- `CLAUDE.md`: the retirement is recorded, the old text is under "Retired rules (history)", and the replacement is described. New engine and summary are added to the map.
- `README.md`: new engine, new section, NVIDIA key setup, upload notice, credit. The intro no longer claims there is never an overall reading.
- `docs/demo-script.md`: "why no single score" is rewritten. New answers say plainly that this changed, why the assessment is separate from the evidence, and why it has no number.
- `docs/demo-day-checklist.md`: new start options, NVIDIA key step (3b) with the terms and the faces problem, and updated "what not to claim".

## Item 6: verification

Run on the final code, with no `NVIDIA_API_KEY` in the environment.

| Check | Result |
|---|---|
| **Clean restart** | **NOT DONE.** Stopping the running stack was blocked by the session's permission system, so it was not retried another way. The checks below ran against the owner's running `demo:ai:local` stack. Its API had reloaded this code through `node --watch`, but its Python services were not restarted. |
| `npm test` | 202 tests: 201 passed, 0 failed, 1 skipped (the live NVIDIA check, no key) |
| `npm run preflight` | READY, 0 failing, 0 warnings. NVIDIA engine: "no key (expected)" |
| Playwright, full suite | 40 tests: 33 passed, 0 failed, 7 skipped |
| Vite build | Passed |
| Three clips end to end | All COMPLETED. Headlines match `docs/demo-day-checklist.md`, and the NVIDIA row is INCONCLUSIVE (not configured) on each. Output: `docs/engines-demo-clips-integrate-sentinel-2026-11-03.json` |
| Stub AI analyst summary | Passed through the real API on clip 2. Run on a second API and client (ports 8001 and 5174, own database) because the running stack could not be restarted in that mode |

**Skipped Playwright tests (7):** one needs the analyst section off or a different mode, depending on the stack; the others are the existing opt-in tests for real AI and real news, which need their own flags.

**Page height at 1080p:** recorded sample 3,485 px (no NVIDIA row, because it is a snapshot); clip 2 with the stub summary open 4,129 px; full-scene run with rows expanded 3,931 px. The new section is below the engine rows and adds one row when off.

**Bugs the run found, fixed in the app:**
- Run status called the not-configured engine "Unavailable" and counted it in "N of M engines ran". It now says "Not configured" and is not counted.
- The not-configured card said "Ran in 0.0 s". An engine that was never called now shows no run time.
- The analyst prompt did not explain that many engines' `raw_score` is certainty in their own outcome, not a probability of manipulation (a NOT_DETECTED can show 0.96). It does now.

**Screenshots** are in `docs/screenshots/2026-11-03-sentinel/`:
- `nvidia-status-not-configured.png`, `nvidia-card-not-configured.png`, `analyst-summary-stub.png`: real runs.
- `nvidia-card-MOCK-result.png`, `nvidia-upload-notice-MOCK-limits.png`: **mocked**, because no key exists. The card's number is test data and says so on screen.

## Not done

- **Clean restart** (see above).
- **Any call to NVIDIA.** Neither the hosted detector nor the Nemotron chat provider has been run against the real service, so the function id, the probability check and the chat request are untested live.
- **Real LLM run of the analyst summary.** Only the stub and mocked providers have run. A small local model may fail the strict validator often; that has not been measured.

## Per-upload opt-in

The owner will use this engine for demonstration only, under NVIDIA's trial terms: no uploads of faces, no publishing of results, no real-world deployment. So a key alone no longer sends anything.

| State | Checkbox | Row | Sent |
|---|---|---|---|
| No key | Hidden | INCONCLUSIVE `not_configured`, "needs NVIDIA_API_KEY" | Nothing |
| Key, unticked (default) | Shown, unticked | INCONCLUSIVE `not_requested`, "Not requested for this upload" | Nothing |
| Key, ticked | Shown, ticked | The engine's result | That video, without audio |

- **Enforcement:** `analyseNvidiaSvd` is the only path to the upload. Its `requested` defaults to false and must be exactly `true`. The route accepts only the form value `nvidia=true`, stored as `nvidiaRequested` on the job.
- **Record:** `nvidia_upload` is filled in the moment an upload starts, so it holds even if the engine then fails or times out. A failed call therefore reads "yes": the video may have left. It appears in the audit panel, the JSON and the server PDF.
- **Beyond the engine:** "nothing is ever sent to NVIDIA unless the box was ticked" also covers the chat provider. The NVIDIA analyst runs only for ticked uploads, including in automatic mode. The headline summary belongs to no upload, so it cannot use NVIDIA at all, and `demo:ai:nvidia` leaves it off.
- **Test answers are labelled:** an answer from a loopback target carries "TEST: this answer came from a local test server, not from NVIDIA" on the card.

**Notice text:** set by the owner. The API serves it from `UPLOAD_NOTICE` in `server/src/nvidia-svd.js`; the UI and tests read that constant, so change it only there.

**Verification** (on the owner's running stack, which has no key; no call was made to NVIDIA):

| Check | Result |
|---|---|
| `npm test` | 211 tests: 210 passed, 0 failed, 1 skipped (live NVIDIA check) |
| Playwright, no-key stack | 43 tests: 33 passed, 0 failed, 10 skipped |
| Playwright, unchecked and checked | 2 passed, on a second API with a dummy key and the local mock. The mock's own counter read 0 calls after unticked and 1 after ticked |
| Preflight | READY, 0 failing, 0 warnings |
| Vite build | Passed |

`server/test/nvidia-opt-in.test.js` proves zero calls unticked and exactly one ticked through the real upload route, with a key configured and a mock counting gRPC calls.

**Page height at 1080p:** clip 2, unticked, rows collapsed: 3,608 px.

**Skipped in this run:** the stub analyst browser test needs a stub-mode stack, and the running stack is in Ollama mode. The stub's server tests passed.

Screenshots: `docs/screenshots/2026-11-03-nvidia-opt-in/`. Files with `MOCK` in the name show the local mock's test data.

## Later change: Whisper removed

The owner removed Whisper from the platform on 3 Nov 2026. The analyst now receives engine results only, so what this document says about transcripts describes the earlier state. `normalize.js` hides Whisper rows on older stored jobs.
