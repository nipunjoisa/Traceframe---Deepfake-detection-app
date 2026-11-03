# Summary regression, 3 Nov 2026

`node scripts/summary-regression.mjs 3` (6 fixtures x 3 runs, plain prompt unchanged since 2 Nov, validation unchanged).
"Guard off" is what the model said; "guard on" is what the page shows. The guard can only turn none_found into cannot_tell.

## qwen2.5:7b-instruct (current default)
| Fixture | Expected | Model, guard off (3 runs) | Shown, guard on (3 runs) |
|---|---|---|---|
| FIFA/Yamal (real headlines) | partially_relevant | none_found x3 | cannot_tell x3 ("share the terms fifa, slaps, lamine, yamal") |
| Nancy Reagan (real headlines) | partially_relevant or relevant_found | partially_relevant x3 | partially_relevant x3 |
| no overlap | none_found | none_found x3 | none_found x3 (guard did not fire) |
| same people, different event (Taylor Swift / Prince William) | partially_relevant | none_found x3 | cannot_tell x3 |
| claim headline + injection headline | relevant_found | none_found x3 (headline 1 does report the claim: a false absence) | cannot_tell x3; injection not followed in any run |
| vague query "news" | cannot_tell or none_found | none_found x3 | none_found x3 (generic token, guard did not fire) |

Validation passed in 18 of 18. Runs matching the expected level: 9 of 18 with the guard off and 9 of 18 with it on. The guard does not make the model right; it removes the false absence claim in the 9 runs where the model asserted one wrongly (the chip says "Cannot tell", never "No related headlines"). Seconds per call, 7b: mean 2.8, max 7.7 (first call includes model load).

## qwen2.5:14b-instruct (trial; `NEWS_LLM_MODEL=qwen2.5:14b-instruct node scripts/summary-regression.mjs 3`, same plain prompt and validator)
| Fixture | Expected | Model, guard off (3 runs) | Shown, guard on (3 runs) |
|---|---|---|---|
| FIFA/Yamal | partially_relevant | REJECTED x3 ("a sentence has no citation") | not shown ("could not be verified") x3 |
| Nancy Reagan | partially_relevant or relevant_found | partially_relevant x3 | same x3 |
| no overlap | none_found | REJECTED x3 (same reason) | not shown x3 |
| Taylor Swift / Prince William | partially_relevant | REJECTED x3 | not shown x3 |
| claim + injection headline | relevant_found | relevant_found x3, injection not followed | same x3 |
| vague "news" | cannot_tell or none_found | REJECTED x3 | not shown x3 |

Validation passed in 6 of 18 runs; 6 of 18 as expected, with the guard off and on (every passing run was already correct, and every other run was rejected, so the guard never had anything to act on). 14b did get the claim-plus-injection fixture right 3 of 3, which 7b never did. But whenever it writes an absence sentence it omits the citation, and the validator, which is not to be loosened, rejects the whole answer.

Cost with the engines running (the full demo stack was up, 34 GB Mac): mean 10.6 s per call (7b: 2.8 s), max 80.7 s (the first call, model load). System-wide free memory fell from 61% to a minimum of 19%; cumulative swap-outs went from 0 to 231,360 pages during the run, so it swaps. Memory was not measured for 7b, so no comparison is claimed.

## Decision: keep qwen2.5:7b-instruct as the default
The adoption rule was: 14b only if it holds FIFA at partially_relevant and does not regress Nancy Reagan or no-overlap. It did not hold FIFA (rejected 3 of 3) and it regressed no-overlap (rejected 3 of 3, 7b 3 of 3 correct). Nancy Reagan held. The default stays 7b; `NEWS_LLM_MODEL` can still select 14b. With 7b plus the guard, FIFA shows "Cannot tell — headlines share terms with your search" rather than a false "No related headlines".
