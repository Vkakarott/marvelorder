# Automatic Marvel title discovery: current state and migration plan

## Decision needed

**A newly announced Marvel title does not reliably enter the published catalog by itself today.** A daily GitHub Actions workflow is configured, but the latest commit touching `src/json/listings.json` is from July 27, 2026, and the checked-in regression report is dated March 25, 2026. This repository audit cannot establish whether the scheduled workflow is currently enabled, whether its secrets work, or whether recent runs succeeded. Even if it runs, the pull only discovers records already associated in TMDB with one of five configured companies or present in one of three configured TMDB lists. A new announcement absent from those TMDB paths is invisible to this pipeline.

The desired behavior is unattended publication of high-confidence titles and updates, with ambiguous candidates suppressed and automatically reconsidered. This follows the accepted [scale-to-zero decision](../decisions/001-scale-to-zero-data-automation.md); human review is an optional escape hatch, not a required queue.

## Evidence from the current repository

| Stage | Current implementation | Consequence |
| --- | --- | --- |
| Discovery | `scripts/pull.ts` calls TMDB `/3/discover/movie` and `/3/discover/tv` for five `TMDB_COMPANIES` IDs in `src/config.ts`, and `/3/list/{id}` for three `TMDB_LISTS`. `TMDB_COLLECTTIONS` is configured but is not called by `pull.ts`. | Company/list association controls entry. It is neither a complete Marvel universe classifier nor an official announcement feed. |
| Local snapshots | `pull.ts` merges fetched records and writes `src/json/listings.json`, then upserts `src/pages/pt-br/{slug}-{id}.md`. Existing Markdown frontmatter survives and takes precedence over the embedded TMDB block (`src/helpers/markdown-page.ts`). | Markdown is the published per-title record; JSON is the pull snapshot and a signal for homepage confidence. No live TMDB call is required to render the site. |
| Curation | There are 252 records in the JSON snapshot and 380 `pt-br` Markdown files at audit time. `src/helpers/node/listing-files.ts` excludes drafts. `src/helpers/node/homepage-listings.ts` applies filtering, confidence rules, duplicate collapse, and season presentation; the current built homepage displays 220 cards. `src/helpers/node/listing-source-overrides.ts` contains source-backed date and poster exceptions. | A fetched title is not necessarily visible on the homepage; past records and manual overrides can outlive the latest TMDB pull. |
| Enrichment | TMDB provides identity, title, synopsis, release/air date, genres, ratings, poster/backdrop paths, and company/list tags. `scripts/pull-mcu-timeline-sheet.ts` matches a Google Sheet to existing Markdown and supplies in-universe order, not primary discovery. Fanart.tv is used for manually recorded logo paths, not title discovery. Character credits and poster colors have separate snapshot jobs. | Neither the sheet nor fanart.tv closes the announced-title discovery gap. |
| Updates | `.github/workflows/flat.yml` schedules daily at 00:00 UTC and permits manual dispatch. It runs the sheet pull, TMDB pull, character pull, palette pull, tests, build, then `git add -A` and pushes a generated commit. `pull.ts` paces TMDB requests at two seconds by default and retries transient failures. | The configured path is automatic but its current execution health has not been verified. `git add -A` is broader than a generated-data allowlist. The top-of-hour schedule is vulnerable to delay. |
| Safeguards | `pull.ts` writes `src/json/tmdb-regression-report.json` for missing IDs, suspicious title changes, media-type changes, cleared dates, and adult flips. Missing IDs and suspicious changes currently emit warnings; they do **not** by themselves fail the job. Duplicate/replacement consolidation is bounded to ten per run. | A successful build is not a complete publication safety gate. Missing records or wrong upstream values can still alter the snapshot or Markdown. |
| Deployment | Git commits to `main` trigger production deployments in the existing Vercel project; commit `ed116e6c` was observed `READY` on `marvelorder-lime.vercel.app`. `marvelorder.com` currently resolves through a different Cloudflare path and did not show the same content in the earlier production audit. | The publishing pipeline needs an explicit canonical target and a post-deploy smoke test. A successful Git push alone does not prove the domain users visit is current. |

## Target architecture, without a second public source of truth

Keep the existing Markdown title records and checked-in JSON as the public build inputs. Add a **temporary observation and candidate stage** within one sync command. Candidate state is diagnostic, bounded, and never rendered directly. The command should produce a proposed diff in a temporary directory, validate it, then atomically replace the checked-in artifacts only when all gates pass.

### 1. Discover through complementary signals

- Continue TMDB company discovery and lists; page through each source with recorded source URL and fetch time.
- Add bounded discovery adapters for official Marvel movie/TV browse pages and announcements, Disney/Marvel press releases, and Sony/other rights-holder release slates as appropriate. Prefer official feeds or structured data where available; pin a parser fixture for each page shape. These are corroboration and announcement sources, not a parallel public catalog.
- For official announcements that lack a TMDB ID, retain a non-public candidate keyed by source URL plus normalized title, media type, and announcement context. Recheck it on later runs. Do not invent a TMDB identity or publish a title solely from an ambiguous name.
- Use TMDB search only to resolve **new official candidates**, not as an unrestricted name search across all results. Require media type, release window, studios/franchise evidence, and independent agreement. A company association alone is insufficient for a Marvel decision; absence of that association is not disqualifying when official evidence exists.

### 2. Resolve identity and Marvel relevance

- Canonical identity remains `movie:{tmdbId}` or `tv:{tmdbId}`. Keep stable site URLs with the ID suffix, and use `src/json/listing-redirects.json` for confirmed renamed slugs or replaced IDs.
- Score evidence separately for **same title** and **belongs in Marvelorder**. Compare title aliases, media type, year/window, synopsis, rights holder, official URL, TMDB companies, list provenance, and known franchise relationships. Never merge on title alone; film/TV homonyms remain distinct.
- Classify candidates as `accepted`, `suppressed`, `superseded`, or `rejected`. Accept only deterministic high-confidence cases, including strong official evidence plus a unique TMDB match. Keep reason codes for suppressed cases and re-evaluate on subsequent runs. Optional human overrides require an evidence URL and expiration/recheck policy, but normal operation must not depend on review.
- Require an explicit, corroborated old→new mapping before replacing a TMDB ID. A missing TMDB result, changed name, or similar poster is not sufficient.

### 3. Incrementally update fields

- Fetch details for newly accepted IDs and for existing IDs whose upstream version or change window indicates a possible update; schedule a slower full reconciliation to catch missed changes. Cache ETag/Last-Modified where supported, otherwise hash normalized observations. Bound calls per run and resume on the next run.
- Record per-field provenance (`source`, `source URL`, `observedAt`, `precision`, `confidence`) in a compact audit artifact. Keep public Markdown as the selected value. Official studio dates outrank TMDB for the same release event; never mix cinema dates with streaming dates or season air dates.
- Empty fields cannot erase populated fields. Lower-precision dates cannot silently replace higher-precision dates. Status transitions (announced → scheduled → released, canceled/removed) require corroboration, and a temporary source omission cannot delete a title. Poster changes require a valid existing TMDB path or source-backed override; retain the last working image if the new asset fails validation. Fanart logos remain optional enrichment.
- Generate title pages, JSON snapshot, redirects, character and palette snapshots from the resolved title set in a fixed order. A failed downstream enrichment step must not leave half-updated public artifacts.

### 4. Validate, publish, and observe

- Validate schema, unique namespaced identities, unique active Markdown path, redirect loops, source links, date precision, and snapshot↔Markdown consistency. Reject runs that exceed bounded budgets for additions, removals, date changes, type flips, title churn, and poster failures. Turn `tmdb-regression-report.json` from a warning into a gate with known exceptions.
- Run existing tests, lint, typecheck, and build against fixtures for a clean title, renamed title, homonymous film/TV, duplicate TMDB observations, missing upstream record, official/TMDB date conflict, new announcement without a TMDB ID, and temporarily broken source.
- Change the scheduled job to commit an explicit generated-file allowlist, with concurrency protection and an expected `main` head check before push. Use a non-00 minute and add a bounded freshness signal (last successful sync timestamp and counts). If source fetch or validation fails, leave Git and production unchanged.
- Let the existing Vercel Git integration deploy the validated `main` commit. Verify target `production`, `READY`, exact SHA, alias, and smoke-test an existing title and a new title. Investigate the `marvelorder.com`/Vercel divergence and choose the public canonical domain before claiming customer-facing publication.

## Cost and failure budget

The current two-second request spacing caps the TMDB path around 30 requests/minute before retries. Preserve a low request budget, exponential backoff, `Retry-After`, and a maximum wall time; reserve detail requests for changed or unresolved IDs. TMDB documents no old fixed 40-per-10-second cap but still enforces upper limits, so production should respond to 429 rather than assume an entitlement. TMDB's developer API is free for noncommercial use with attribution; commercial use needs separate terms. Check that the intended product use is covered before increasing dependency on it. Official pages may have no API contract and can change HTML or block automated retrieval; adapter failure should suppress new candidates, not fail the public site. [TMDB rate limiting](https://developer.themoviedb.org/docs/rate-limiting), [TMDB API FAQ](https://developer.themoviedb.org/docs/faq)

GitHub Actions standard hosted runners are free for public repositories, but scheduling can be delayed and public-repository scheduled workflows can be disabled after 60 days without activity. Build/runtime quotas and Vercel deployment limits depend on the account plan; one daily data commit only when the snapshot changes keeps deploy usage bounded. If a sync fails for months, the last checked-in site must remain usable. [GitHub Actions billing](https://docs.github.com/en/actions/concepts/billing-and-usage), [scheduled workflow behavior](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows), [Vercel limits](https://vercel.com/docs/limits)

## Incremental rollout and decisions for validation

1. **Restore visibility into current automation:** inspect recent workflow runs, secret availability without exposing values, workflow enabled state, and deployment mapping. Establish a baseline freshness report. Do not run a live pull until candidate safety gates exist.
2. **Add read-only discovery fixtures and a dry-run diff:** compare current TMDB results with official announcement signals and quantify false positives/negatives. No public records change.
3. **Add identity, confidence, provenance, and monotonic update rules:** reuse existing Markdown and JSON outputs; introduce only bounded non-public candidate/audit artifacts. Test against historical title changes and adversarial source regressions.
4. **Gate and automate publication:** transactional artifact generation, full validation, narrow Git add, race protection, production SHA/alias smoke checks, freshness monitor. Exercise both successful and failed scheduled runs.
5. **Expand official sources gradually:** start with Marvel Studios/Marvel Television and Sony film slates; add other rights holders only after measuring coverage and parser reliability.

Open product decisions: which official Marvel adaptations and adjacent productions belong in the catalog; whether documentaries/specials count as titles; which domain is the canonical public site; whether a future title without a TMDB record may be published (recommended: no, until stable identity exists). None of these decisions requires manual review of routine high-confidence updates.
