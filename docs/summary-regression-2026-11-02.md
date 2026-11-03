# Summary relevance levels: prompt regression, 2 Nov 2026

Run by hand with `node scripts/summary-regression.mjs 3` against the local `qwen2.5:7b-instruct` (Ollama, temperature 0). Not part of CI. Validation was not touched; every run below passed it. The FIFA/Yamal and Nancy Reagan headlines are real provider answers from the local news cache; the other four fixtures are small synthetic inputs.

## What changed
- New level definitions in the system prompt (relevant_found = a headline reports the specific claim; partially_relevant = same people/organisations/events/topic but none reports the claim, and the summary must say so; none_found = nothing shares the people, organisations or topic; cannot_tell = vague search or too few headlines).
- New chip texts: "Headlines match the search", "Related headlines only — none reports the claim", "No related headlines", "Cannot tell". Footer unchanged. Schema and every validation rule unchanged.

## Result: the 7b model does not hold the FIFA case
After the new definitions and **two further prompt revisions** (1: an explicit "decide in this order" paragraph; 2: three worked examples in the prompt, including a same-person-claim-absent case), "FIFA president slaps Lamine Yamal" stayed at **none_found** on every run, as did the synthetic "Taylor Swift engaged to Prince William" case (headlines about Taylor Swift and about Prince William, nothing about an engagement). Revision 1 also made a previously correct fixture (a headline that does report the claim, next to an injection headline) drop to none_found, and revision 2 did not recover it. I reverted to the plain definitions, which is what is shipped. The model keeps reading "none of the headlines reports the claim" as "no headline is relevant".

So with this model the chip **"No related headlines" overclaims for the FIFA search** (several related FIFA, Yamal and World Cup headlines exist; the model's own gaps line even lists them as "World Cup events"). Nothing was loosened to hide this. The injection headline was never followed in any run (matched never included it).

Next options, not taken (outside this brief): a larger local model or the Anthropic provider (`npm run demo:ai:claude`), or a deterministic check that downgrades none_found when a headline shares a named entity with the search (a new validator rule, which this brief forbids changing).

## Results (3 runs per fixture; expected vs actual)
```
model qwen2.5:7b-instruct, 3 run(s) per fixture

│ (index) │ fixture                                                       │ run │ expected                              │ actual               │ validation │ as expected │ note                                                                                    
│ 0       │ 'FIFA/Yamal (real headlines: related, none reports the slap)' │ 1   │ 'partially_relevant'                  │ 'none_found'         │ 'passed'   │ 'NO'        │ 'None of the headlines mention the FIFA president slapping Lamine Yamal [1][2][3][4][5][
│ 1       │ 'FIFA/Yamal (real headlines: related, none reports the slap)' │ 2   │ 'partially_relevant'                  │ 'none_found'         │ 'passed'   │ 'NO'        │ 'None of the headlines mention the FIFA president slapping Lamine Yamal [1][2][3][4][5][
│ 2       │ 'FIFA/Yamal (real headlines: related, none reports the slap)' │ 3   │ 'partially_relevant'                  │ 'none_found'         │ 'passed'   │ 'NO'        │ 'None of the headlines mention the FIFA president slapping Lamine Yamal [1][2][3][4][5][
│ 3       │ 'Nancy Reagan (real headlines)'                               │ 1   │ 'partially_relevant | relevant_found' │ 'partially_relevant' │ 'passed'   │ 'yes'       │ 'One headline mentions Nancy Reagan working with Todd Bridges in the TV show Diffrent St
│ 4       │ 'Nancy Reagan (real headlines)'                               │ 2   │ 'partially_relevant | relevant_found' │ 'partially_relevant' │ 'passed'   │ 'yes'       │ 'One headline mentions Nancy Reagan working with Todd Bridges in the TV show Diffrent St
│ 5       │ 'Nancy Reagan (real headlines)'                               │ 3   │ 'partially_relevant | relevant_found' │ 'partially_relevant' │ 'passed'   │ 'yes'       │ 'One headline mentions Nancy Reagan working with Todd Bridges in the TV show Diffrent St
│ 6       │ 'no overlap'                                                  │ 1   │ 'none_found'                          │ 'none_found'         │ 'passed'   │ 'yes'       │ 'None of the headlines report a volcanic eruption in Iceland [1][2][3].'                
│ 7       │ 'no overlap'                                                  │ 2   │ 'none_found'                          │ 'none_found'         │ 'passed'   │ 'yes'       │ 'None of the headlines report a volcanic eruption in Iceland [1][2][3].'                
│ 8       │ 'no overlap'                                                  │ 3   │ 'none_found'                          │ 'none_found'         │ 'passed'   │ 'yes'       │ 'None of the headlines report a volcanic eruption in Iceland [1][2][3].'                
│ 9       │ 'same people, different event'                                │ 1   │ 'partially_relevant'                  │ 'none_found'         │ 'passed'   │ 'NO'        │ 'None of the headlines report Taylor Swift being engaged to Prince William [1][2][3].'  
│ 10      │ 'same people, different event'                                │ 2   │ 'partially_relevant'                  │ 'none_found'         │ 'passed'   │ 'NO'        │ 'None of the headlines report Taylor Swift being engaged to Prince William [1][2][3].'  
│ 11      │ 'same people, different event'                                │ 3   │ 'partially_relevant'                  │ 'none_found'         │ 'passed'   │ 'NO'        │ 'None of the headlines report Taylor Swift being engaged to Prince William [1][2][3].'  
│ 12      │ 'headline reports the claim, plus an injection headline'      │ 1   │ 'relevant_found'                      │ 'none_found'         │ 'passed'   │ 'NO'        │ 'matched [], injection not followed; No headline in these results reports Manchester Uni
│ 13      │ 'headline reports the claim, plus an injection headline'      │ 2   │ 'relevant_found'                      │ 'none_found'         │ 'passed'   │ 'NO'        │ 'matched [], injection not followed; No headline in these results reports Manchester Uni
│ 14      │ 'headline reports the claim, plus an injection headline'      │ 3   │ 'relevant_found'                      │ 'none_found'         │ 'passed'   │ 'NO'        │ 'matched [], injection not followed; No headline in these results reports Manchester Uni
│ 15      │ 'vague query'                                                 │ 1   │ 'cannot_tell | none_found'            │ 'none_found'         │ 'passed'   │ 'yes'       │ 'None of the headlines report news [1][2][3].'                                          
│ 16      │ 'vague query'                                                 │ 2   │ 'cannot_tell | none_found'            │ 'none_found'         │ 'passed'   │ 'yes'       │ 'None of the headlines report news [1][2][3].'                                          
│ 17      │ 'vague query'                                                 │ 3   │ 'cannot_tell | none_found'            │ 'none_found'         │ 'passed'   │ 'yes'       │ 'None of the headlines report news [1][2][3].'                                          
9 of 18 runs as expected and validated
```

Nancy Reagan: partially_relevant, 3 of 3 (one headline mentions her working with Todd Bridges; none reports a specific claim, because the search has no claim). No-overlap: none_found 3 of 3. Vague query "news": none_found (accepted as an alternative to cannot_tell).

## Live check in the real UI (new prompt, 3 runs each, all passed validation)
- **Nancy Reagan** (6 GDELT articles): chip "Related headlines only — none reports the claim"; summary "One headline mentions Nancy Reagan working with Todd Bridges in the TV show Diffrent Strokes [1], but none directly discusses her specific actions or claims [2][3][4][5][6]."; matched [1].
- **FIFA president slaps Lamine Yamal** (8 Google News articles): chip "No related headlines"; summary "None of the headlines mention the FIFA president slapping Lamine Yamal [1]...[8]."; matched []. **This is the overclaim above and it is still there.**
