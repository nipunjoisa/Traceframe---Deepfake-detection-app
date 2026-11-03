# Sample video links: status (investigation only, 2 Nov 2026)

Nothing was downloaded, re-created or restored, and nothing under `dfd-data` was modified. All checks were read-only.

## Correction to the earlier report
The 1 Nov sanity doc said the sample folder held dangling links. **`layer2-demo/sample_videos` holds no links at all**: its 249 files are ordinary files and all open. The dangling links are in **`dfd-data/scratch/p38_infer_test`**, the Layer 1 inference-test folder.

## Counts
| Location | Entries | Symlinks | Dangling | Working |
|---|---|---|---|---|
| `p38_infer_test/cocovideo` (100 real + 100 fake) | 200 | 200 | **200** | 0 |
| `p38_infer_test/df26` | 200 | 200 | **200** | 0 |
| `p38_infer_test/ffpp_df40` | 200 | 100 | **100** | 100 (the DF40 copies are real files) |
| `p38_infer_test/genvidbench` (100 real + 100 fake) | 200 | 0 | 0 | 200 |
| `layer2-demo/sample_videos/{cocovideo_100, real, fake, fake_fullscene}` | 100 + 50 + 50 + 49 (+150 in `cocovideo_100/_unused_from_aborted_runs`) | 0 | 0 | all |

## Where the dangling links point
- CoCoVideo: `dfd-data/raw/cocovideo/CoCoVideo-26K_extracted/{generated_videos,original_videos}/...` (the folder no longer exists).
- DF26: `dfd-data/raw/df26/{real,fake}/...` (folders no longer exist).
- FF++: `dfd-data/raw/ffpp/original_sequences/youtube/c23/videos/...` (folder no longer exists).

## What removed them
`dfd-data/logs/m47_cleanup.log`, **27 Oct 2026 16:27** (the dfd-v2 "m47" cleanup step), deleted, in this order: `raw/genvidbench/GenVidBench/{Pair2,Pair1,6.7m}`, `raw/df40_hf/train`, **`raw/cocovideo/CoCoVideo-26K_extracted`**, **`~/Downloads/CoCoVideo-26K`**, `raw/df26/{fake,real,frames}`, **`raw/ffpp/original_sequences`**, `pixels`, `pixels_n2`, `eval_degraded`. The directory timestamps under `raw/` all read 27 Oct 16:27, matching the log. It was a deliberate cleanup, not a move and not an unmounted volume (`/Volumes` holds only the system volume link; nothing there is missing).

Separately, the CoCoVideo archive itself was already unusable: `raw/cocovideo/CoCoVideo-26K.zip` is **0 bytes** (22 Oct 20:50) beside `quota_page_2026-10-21T1831.html` and `CoCoVideo-26K.zip.rejected_reply.html`, i.e. the Google Drive download was refused by its quota page. So the extracted copy was the only copy, and m47 deleted it. What survives of CoCoVideo is the manifests (`dfd-data/manifests/cocovideo_*.csv|parquet`, with SHA-256 per file) and frame PNGs under the manifests' `pixel_path` entries (the `pixels` folder was also deleted by m47).

## Do any of the 100 sample videos still exist?
- The 100 CoCoVideo files linked from `p38_infer_test/cocovideo` (50 real + 50 fake used in the brief): **not as such**. A file-name search of the whole Mac (Spotlight) found 5 of the 200 linked names elsewhere, all inside `layer2-demo/sample_videos/cocovideo_100`: **4 are byte-identical** to the CoCoVideo manifest (SHA-256 match: `celebv_YCuU4SjcS2A_15`, `celebv_YCuU4SjcS2A_17`, `celebv__IT9jmLChDA_2`, `celebv_Y5EkcuhBwiU_0`, all real clips) and 1 differs (`pixabay_natural_wonders_5937573_merged`, re-encoded). No fake CoCoVideo clip was found anywhere.
- `layer2-demo/sample_videos/cocovideo_100` is a different set of 100 files (mostly real CoCoVideo-family clips, YouTube-ID and Pixabay names); it is not a 50/50 labelled set.
- Working labelled sets that do exist: `p38_infer_test/genvidbench` (100 real + 100 fake, regular files; the substitute used in the sanity run) and `layer2-demo/sample_videos/{real,fake}` (FF++/DF40 face-swap clips) and `fake_fullscene` (49 GenVidBench Kling-type clips).

## To get CoCoVideo back (not done, listed only)
Re-download `CoCoVideo-26K.zip` (the Drive quota must have reset) and extract to `dfd-data/raw/cocovideo/CoCoVideo-26K_extracted`; the 200 links in `p38_infer_test/cocovideo` would then resolve again, because the link targets are exact paths.
