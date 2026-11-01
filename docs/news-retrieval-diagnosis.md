# News retrieval diagnosis (1 Nov 2026)

Evidence only; no fix is described here as done. Fixes are logged in `docs/overnight-2026-11-01.md`.

## 0.1 GDELT DOC 2.0 called exactly as the server does
`GET https://api.gdeltproject.org/api/v2/doc/doc?query=<q>&mode=artlist&format=json&maxrecords=6`, three queries 6 s apart, from this Mac, first call after hours of silence:

| query | HTTP | content-type | latency | body (first 200 chars) |
|---|---|---|---|---|
| deepfake | 429 | (none) | 11.4 s | `Please limit requests to one every 5 seconds or contact kalev.leetaru5@gmail.com for larger queries. All high-traffic users should switch to our ngrams dataset: https://blog.gdeltproject.org/using-the` |
| Manchester United | 429 | (none) | 15.3 s | same text |
| climate summit | 429 | (none) | 12.1 s | same text |

So GDELT is throttling this machine's IP regardless of our spacing (the first request after a long idle was already rejected). The answer is plain text, not JSON, and takes 11 to 15 s to arrive. This session it came as HTTP 429; earlier in the project the same text was seen with HTTP 200 and was once cached as "no articles" (the poisoned entry), which is why the body must be checked and not only the status. No `Retry-After` header is sent.

## 0.2 Request count per search (code path, then measured)
- Client: no component calls GDELT. The query is a field of the upload form, sent once with the video. `main.jsx` has no `StrictMode`, there is no effect, focus handler or timer that re-sends it, and no per-entity fan-out.
- Server: one analysis calls `contextualSearch` once, which calls `searchGdelt` once. Inside it, a failed attempt (429, timeout, any network error) is retried once after 5 s, so **one user search = 1 upstream request on success and 2 on failure**. The second goes out exactly 5.0 s after the first. There is no global queue and no single-flight: two searches at once (two users, or a test run next to a demo) send overlapping requests, which is how this code can break GDELT's one-request-per-5-seconds limit by itself.
- Measured, not assumed: a throwaway API instance (port 8010, scratch database `traceframe_scratch`, since dropped; engines disabled) with `GDELT_URL` pointed at a counting mock that always answers 429. One search ("FIFA president slaps Lamine Yamal") produced exactly two requests, at +0.0 s and +5.0 s, and the analysis finished with `context.status = RATE_LIMITED` after 7.1 s. The live database was not touched.
- Conclusion: we are not fanning out, but we double every failing search and we have no cross-search spacing. With the IP already throttled, our own retry adds load for no benefit, and concurrent runs can add more.

## 0.3 The queries that failed for the user
The server did not log queries, but every analysis stores its query and context outcome, so I read them from the database (read-only). All 24 searches ever made:

| when (UTC) | query | outcome |
|---|---|---|
| 23 Oct | "flood in Bengaluru" x3 | GDELT timeout (12 s), then HTTP 429 twice |
| 23 Oct | "Bengaluru flood" x5 | RATE_LIMITED x2, timeout (12 s and 20 s) x3 |
| 23 Oct | "Nancy Reagan" x3 | RETRIEVED (1 live, 2 cache) |
| 30 Oct 16:35 | "Football Manchester United" | RETRIEVED live (6 articles); later 9 cache hits |
| 30 Oct 16:38 | "FIFA president slaps Lamine Yamal. " | **NO_RESULTS, cached as empty for 24 h** (this is the poisoned entry; deleted last session) |
| 30 Oct 17:13 | "FIFA PRESIDENT SLAPS LAMINE YAMAL ON HIS FACE. " | RATE_LIMITED (429) |
| 1 Nov 10:57 | "FIFA president slaps Lamine yamal" | RATE_LIMITED (429) |

Pattern: every search that worked was a short keyword query ("Nancy Reagan", "Football Manchester United") answered on the first try; every user-typed sentence ("FIFA president slaps Lamine Yamal ...") failed, either because GDELT was already rate-limiting this IP or, in one case, because it returned something that was read as empty. GDELT matches all words of a query, so a long sentence is also likely to return nothing even when not throttled; I cannot verify that now because GDELT will not answer.

## Root cause
1. GDELT rate-limits this IP and takes 11 to 15 s to say so; with one provider, every uncached query fails.
2. Our retry doubles each failing search and there is no queue, single-flight or backoff cap across searches.
3. Only short keyword queries were ever served from cache; sentences are never cached because they never succeeded.
4. A plain-text GDELT reply was once stored as an empty result (fixed last session; a real empty and a failure must stay different states).
