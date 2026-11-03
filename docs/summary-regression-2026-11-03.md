# Summary regression, 3 Nov 2026

`node scripts/summary-regression.mjs 3` (6 fixtures x 3 runs, plain prompt unchanged since 2 Nov, validation unchanged).
"Guard off" is what the model said; "guard on" is what the page shows. The guard can only turn none_found into cannot_tell.

## qwen2.5:7b-instruct (current default)
| Fixture | Expected | Model, guard off (3 runs) | Shown, guard on (3 runs) |
|---|---|---|---|
| FIFA/Yamal (real headlines) | partially_relevant | none_found x3 | cannot_tell x3 ("share the terms fifa, president, lamine, yamal") |
| Nancy Reagan (real headlines) | partially_relevant or relevant_found | partially_relevant x3 | partially_relevant x3 |
| no overlap | none_found | none_found x3 | none_found x3 (guard did not fire) |
| same people, different event (Taylor Swift / Prince William) | partially_relevant | none_found x3 | cannot_tell x3 |
| claim headline + injection headline | relevant_found | none_found x3 (headline 1 does report the claim: a false absence) | cannot_tell x3; injection not followed in any run |
| vague query "news" | cannot_tell or none_found | none_found x3 | none_found x3 (generic token, guard did not fire) |

Validation passed in 18 of 18. Runs matching the expected level: 9 of 18 with the guard off and 9 of 18 with it on. The guard does not make the model right; it removes the false absence claim in the 9 runs where the model asserted one wrongly (the chip says "Cannot tell", never "No related headlines"). Seconds per call, 7b: mean 2.8, max 7.7 (first call includes model load).
