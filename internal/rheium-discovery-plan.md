# Rheium discovery and personalisation

**Coding agent handoff · 30 December 2026 · Reader repository**

## Start here

Build a reading feed that gets better as someone reads, with or without ChatGPT. A reader should be able to say “more like this” or “less like this” with one click. Rheium should discover useful publications, test their articles in a small number of slots and learn which ones deserve more space. The reader retains control over permanent follows, mutes and discovery settings.

**First assignment**

1. Inspect the working tree and complete the verification in PR 1. Preserve existing edits, especially the untracked files that implement semantic scoring and feedback.
2. Implement PR 2A next. Prove that a recommendation can be attributed from retrieval through an actual impression before changing its rank.
3. Continue in dependency order. Keep each change independently reviewable. Ship measurement before enabling a new ranking policy. Work that requires traffic can remain behind a flag while the next increment is built and tested.
4. For each increment deliver the code, tests, evidence against its acceptance criteria, deployment order, rollback instructions and any outstanding assumptions. Report actual results. Separate local checks from deployed behaviour.

**Scope** — Home Finds, the reader for a Find, discovery jobs, recommendations in Settings and the interest sync. Preserve existing behaviour for standalone saved articles, X bookmarks, research briefs, magazine issues and library search. No new infrastructure service, analytics vendor, full feed redesign or additional feedback menu is required.

All new numbers in this document are starting parameters for evaluation. Put them in a versioned policy module with deterministic tests. Preserve current defaults until the corresponding experiment is enabled.

## Quick navigation

- [Current repository and product contracts](#repository-baseline-and-constraints)
- [PR dependencies and implementation tasks](#delivery-sequence)
- [Operational safeguards](#operational-safeguards)
- [Test scenarios and rollout](#evaluation-and-rollout)
- [Commands for the coding agent](#local-verification-commands)

## Repository baseline and constraints

Snapshot taken against local HEAD `80032ab` plus substantial uncommitted changes. A clean checkout of that commit alone is missing work described below. Verify actual files with `git status --short`, `git diff` and an inventory of untracked files. Do not reset, stash, overwrite or indiscriminately stage other changes. If working in another checkout, reconcile the local changes before assuming an implementation is missing.

Read `AGENTS.md`, `convex/_generated/ai/guidelines.md`, the relevant local guides in `node_modules/next/dist/docs/` and `internal/embeddings-improvements.md`. Follow the existing Astryx layout and token rules. Use the existing Clerk identity and authenticated Convex client. Generate Convex bindings via the project tooling on the intended development deployment. Never hand-edit generated files. Use Node 24 if available. The Astryx CLI requires at least Node 22.13 in this workspace.

| Area | Inspect first | Existing behaviour to preserve |
| --- | --- | --- |
| Schedule | `convex/crons.ts`, `convex/settings.ts`, `shared/settings.ts`, `convex/lib/devControls.ts` | Hourly due check, normally four-hour active and 24-hour inactive collection windows. Learning is checked every six hours and adjacent discovery daily. Respect development cron controls and stale-claim checks. |
| Collection | `convex/collect.ts`, `src/lib/reader-server.ts`, `src/lib/materialize-finds.ts` | Scheduled and interactive paths call the same search code but separately map results to extraction and storage. Cover both. |
| Ranking | `shared/search-finds.ts`, `shared/finds-semantics.ts`, `shared/article-links.ts` | Feed polling, Exa, semantic deduplication, relevance scoring, diversity, source caps, up to 20 results and two existing exploration slots. Current local code already supports subject-specific adjacent queries. |
| Learning | `convex/learning.ts`, `convex/learningAction.ts`, `shared/interest-learning.ts` | Decaying interest evidence, manual precedence, muted items, up to eight active learned topics and five active learned sources. |
| Discovery | `convex/adjacentAction.ts`, `shared/adjacent-discovery.ts`, `shared/feed-discovery.ts` | Seed-based search, feed probing and adjacent suggestions exist. The adjacent action currently saves hypotheses and suggested sources. Its returned article candidates are not all passed to collection. |
| Reader | `src/components/home-view.tsx`, `article-row.tsx`, `reader-view.tsx`, `find-feedback.tsx` in the same directory | Home selects four highlighted cards and interleaves other Finds with saved articles and briefs. The screen position differs from the original ranking. |
| Feedback | `convex/finds.ts`, `convex/articles.ts`, `convex/engagement.ts`, `convex/highlights.ts`, `convex/activity.ts` | Votes, saves, dismissals, reading and research signals are distinct. The existing `signals` table belongs to research windows. Keep that contract intact. |
| Integration | `mcp/create-handler.ts`, `mcp/save.ts`, `src/lib/reader-server.ts`, `skills/queue-interest-sync/` | ChatGPT can currently write directly to manual and learned preferences. The Monday task carries its own fallback instructions. |

## Product contracts

| Reader action | Immediate result | Learning effect |
| --- | --- | --- |
| Thumbs up | Show selected state and keep the article in place | Boost similar future articles, with bounded strength |
| Thumbs down | Select down and leave the article accessible | Reduce similar future articles. Never mute a topic or penalise an entire publisher for a single vote |
| Press selected thumb again | Clear selection | Remove the current vote's contribution on the next ranking run |
| Switch thumbs | Replace the prior selection | Use only the latest state for that Find |
| Save or unsave | Preserve bookmark semantics | Save is weaker evidence than a completed read. Undoing a save does not undo a vote |
| Scroll past | No UI change | An eligible exposure can enter the denominator. No explicit negative signal |
| Dismiss through an existing client | Preserve the legacy hide behaviour | Keep separate from thumbs down. Avoid double penalties |
| Follow, mute or change settings | Explicit choice takes precedence | Never promote inferred items into permanent settings. Apply exclusions again before publishing a result |

Keep one source of truth for each decision. Manual preferences belong to `preferences` and `sources`. Existing `learnedInterests` owns active, suggested and muted interests. A proposed `sourceProfiles` record holds evaluation evidence and trial timing. External hints live separately. When displaying a state, derive it in this order — muted, manually followed, active learned, trial, candidate, dormant. A pause of automatic learning must not bypass a mute or silently convert a signal to a permanent preference.

## Delivery sequence

| PR | Deliverable | Depends on | Release boundary |
| --- | --- | --- | --- |
| 1 | Verify the existing vote implementation | Local feedback and semantic ranking changes | UI and persistence verified together |
| 2A | Retrieval attribution and real impressions | 1 | Measurement only |
| 2B | Reading outcomes, active dwell and baseline | 2A | No scoring change |
| 3A | Publication discovery and editorial evaluation | 2A | Shadow evaluation only |
| 3B | Trials, confidence and source lifecycle | 2B, 3A | Simulate transitions before enabling trials |
| 4 | Controlled exploration and ranking | 3B | Compare against current policy, then opt in |
| 5 | Conversation signals and Monday sync | 3A for the candidate path, 4 for full end-to-end evaluation | Deploy the MCP capability before changing the scheduled task |

### PR 1 — Verify thumbs up and down

The working tree already includes the feature. Review and complete it instead of creating a second vote system.

- Trace `FindFeedback` → `setFindVoteAction` → `setFindVote` → `api.finds.setVote`. Confirm that Convex derives identity, checks ownership and accepts only up, down or null. The current vote belongs to the Find, independently of article origin and bookmark state.
- Inspect `loadTasteProfile`, `searchFindsDetailed` and `scoreCandidateSemantics`. Current defaults use at most 20 votes within 45 days, up to 400 characters of title and excerpt, batched embeddings and a bounded adjustment of ±0.12. Capture these as the initial baseline. Do not change host affinity on a vote or apply the same bonus twice to the final score.
- Verify that a vote still persists if embeddings are unavailable. In that case the existing semantic effect can be absent. Report the fallback without claiming the vote changed the ranking.
- Confirm that the controls remain separate from the article link, reachable with a keyboard and usable with touch. Check pressed state, pending clicks, network failure, rollback and error recovery. Clear stale state when switching Find IDs. Check that the card controls do not cover the title or block navigation.
- Verify the same value after navigating between the row, highlighted card and reader footer, refreshing, saving and returning with browser Back. Check a Find whose article body has been pruned by `convex/maintenance.ts`. Preserve the vote on the surviving Find.
- Test mobile and desktop with an authenticated development account. Exercise one slow request and one rejected request. Check that success does not cause a visible loading flash or jump in scroll position. Confirm that a standalone saved article or generated brief has no Find vote control.

**Exit** — all vote states and undo work across surfaces, no publisher penalty, no unauthorised cross-account updates, one embedding batch path and evidence from a real browser. The prior local run reported 404 tests passed and four skipped. Rerun on the current checkout and explain any skipped coverage.

### PR 2A — Preserve attribution and measure actual impressions

**Problem.** `rankFinds` has source information, but both collection paths narrow each item before calling `materializeFinds`. A publication reached via Hacker News and one followed directly can become indistinguishable. Counting everything returned by `finds.list` also inflates the denominator.

**Implement in this order**

1. Define a shared, small `DiscoveryAttribution` contract and Convex validator. Keep new fields optional on existing Finds. Reuse `discoveryKind` for current clients. Introduce a separate `lane` field for experiments so old clients continue to understand core and adjacent articles.
2. Carry attribution through `CandidateFind`, story clustering, `RankedArticleLink`, the scheduled and interactive mapping, `MaterializeFindItem`, the queued item, extracted payload, validators and final `finds` insert or merge. Use one shared mapper for both entry points. Audit `toStoredFinds`, retry paths and pending URLs. Preserve original attribution when a partially materialised record acquires an article ID later.
3. Track the final article publisher separately from the discovery channel. Keep the winning source key plus up to three secondary source keys for diagnostics. A duplicate story shown once contributes one reader outcome. Attribute acquisition to one primary route and editorial quality to the final publisher. Never multiply engagement by the number of referring sites.
4. Create an authenticated batch mutation and a shared client observer for cards and rows. Observe actual DOM elements, including horizontal clipping of the highlight scroller. Use the real rendered position within each surface. Keep existing visual placement.
5. Record a qualified impression after at least 50% visibility for one continuous second in a visible tab. Cancel on exit, unmount or tab hide. Recheck visibility on resume. A deliberate open or vote before the timer completes may qualify immediately. Record that reason and deduplicate the delayed observer callback.
6. Send small batches, for example up to 20 items or every two seconds. Flush best-effort on navigation or hide. Use a short-lived retry queue, bounded retries and one stable key per exposure. Avoid one HTTP request per scroll event. Do not infer impressions for server rendering, prefetch, off-screen cards or old records.
7. Validate ownership, finite bounded positions and known surfaces on the server. Derive time, article association, publisher and lane from server state. Use an indexed lookup and insert or patch in the same Convex mutation to collapse duplicate tabs, retries and rerenders.

**Suggested first vertical slice**

Start with one synthetic story from a test publication syndicated by an aggregator. Drive it through the real ranking and storage functions with fixture fetchers. Show it as a highlighted card, record one view, remount the same Find as a row, then open and finish the article. Assert one exposure with the original publisher, referring aggregator, actual first surface, rank and selected policy. Repeat with the direct collection path. Use this same fixture throughout PRs 2–4 as the cross-layer regression test.

Suggested new files are `shared/discovery-attribution.ts` for the data contract and mapping, `convex/discoveryMetrics.ts` for authenticated writes and internal rollups, and `src/components/use-find-impressions.ts` for the observer. Keep the queue shared per signed-in feed, clear it on sign-out and avoid creating observers per button. Start by testing the pure mapper and visibility state machine. Commit the storage and client wiring only after both boundaries pass.

**Suggested storage**

| Record | Fields and indexes |
| --- | --- |
| `finds.attribution?` | `runKey`, `policyVersion`, `lane`, `retrievalMethod`, `primarySourceKey?`, `otherSourceKeys?`, `matchedTopicKeys?`, `retrievalRank`. Reuse the canonical Find host for publisher identity where valid. |
| `findExposures` | `userId`, `findId`, `articleId?`, `firstSeenAt`, `lastSeenAt`, `surface`, `position`, `reason`, immutable policy and attribution snapshot, optional outcome fields from PR 2B. Index by user and Find, user and firstSeenAt, user and articleId, and expiration time for cleanup. |
| `discoveryRuns` | Optional compact run summaries keyed by user and stable collection claim. Store counts by lane, failures, latency, policy, retrieval cost units and fallback reason. Keep raw article content out of metrics. |

For v1 use one exposure per user and Find while retained. The first qualified view fixes the attribution cohort. Repeated views can update `lastSeenAt` at most once per day. Keep a compact first-exposed marker on the Find or an equivalent deduplication key after raw exposure expiry. When computing a 90-day mature cohort, retain the corresponding daily aggregates for at least 97 days so the seven-day maturation lag is covered. Do not turn a resurfaced Find into a new first exposure.

**Exit** — tests prove both collection paths preserve a publisher and its referring aggregator through extraction, reruns and URL canonicalisation. Fake timers cover 999 ms vs 1,000 ms, partial visibility, background tabs, rapid navigation, scrolling between cards, Strict Mode remounts, duplicate batches, two users and stale IDs. A user viewing three of 20 returned Finds produces three qualified exposures.

### PR 2B — Connect reading outcomes and establish a baseline

Reuse `engagement`, bookmarks, Find votes and highlights. Keep one measurement record per exposed Find and avoid an unbounded stream of per-scroll events.

- In `reader-view.tsx`, extend the existing reading session and flush logic. Progress alone can reach 100% as soon as a short article appears. Measure active time with a monotonic clock while visible, focused and reading. Pause after 60 seconds of inactivity and restart on relevant input. Avoid counting hidden tabs, suspended time or overlapping sessions twice.
- Update the existing engagement transport in `src/app/api/engagement/route.ts`, `src/lib/reader-server.ts` parser and `convex/engagement.ts` together. The current client omits dwell and the mutation ignores updates without an open or higher progress. Accept time-only progress safely. Use a bounded session identifier and cumulative active milliseconds with a server high-water mark to make retries idempotent. Allow only one active reading session to accrue dwell for a user and article at a time, using a short renewable focus lease or equivalent interval deduplication. Never sum two concurrent tabs blindly. Validate deltas, limit flush frequency and expire old session state. Preserve the existing one-time learning event when crossing 80% progress.
- Add a small internal helper to update exposure outcomes from the existing authenticated mutations. Cover both save paths, open, first meaningful finish, user-created highlight, vote change, undo and legacy dismissal. A click and a reader open represent one open. Avoid triggering a research brief or a second learning candidate by recording telemetry.
- Handle out-of-order arrival. A fast click should submit the qualifying exposure with the open when possible. For a delayed impression, reconcile only matching, recent, attributable events. Never attach an old library read or a direct external visit solely because the URL matches. Preserve unattributed events separately from experiment outcomes.
- Store the time of each first outcome needed for the measurement window. Separate current vote and bookmark state from historical actions. Use Find identity when a pruned article is recreated. Do not treat generated briefs, unobserved saved articles or imported bookmarks as failed recommendations.

**Primary metric** — meaningful reads per 100 distinct qualified Find exposures. Use a seven-day outcome window after first exposure and only include mature cohorts in comparisons. A qualifying Find counts once if the reader creates a highlight or reaches at least 80% progress with sufficient active time. Start with a minimum time of 20% of estimated reading duration at 220 words/minute, clamped to 8–60 seconds. Use 20 seconds if word count is unavailable. Keep this metric separate from the current learning threshold.

Example — of 100 mature exposures, 20 qualify by reading time, eight by highlight and five by both. The result is 23 meaningful reads per 100. A thumbs up without a read is a valuable preference signal but contributes zero to this metric.

Report opens, save rate, completion, positive and negative vote rates, distinct useful publishers, duplicate rate, missing attribution, latency and external cost per meaningful read. Break down by surface, position, topic, publisher and discovery lane. Show numerator and denominator. For zero denominators return “insufficient data”. Monitor unusually high short-article completion and missing dwell before judging source quality.

**Measurement output** — begin with an internal, paginated report or test harness, with no new public analytics endpoint. Include exposure date range, maturity cutoff, policy version, surfaced count, eligible count, total meaningful reads, rate and attribution gaps. Materialise daily aggregates keyed by reader, cohort date and policy before expiring raw exposure rows. Keep a publisher dimension for source evaluation. Recomputing a closed day must replace that day's values idempotently. Keep seven-day label windows fixed when a user reopens an older article.

**Exit** — tests exercise time-only flushes, retries, hidden tabs, idle time, very short articles, highlights plus finishes, simultaneous sessions, unsaving, vote undo, late events, account isolation and a fixed-clock cohort calculation. Capture baseline reporting without changing production ordering.

### PR 3A — Discover and evaluate possible publications

**Goal** — find better writing on established interests as well as neighbouring subjects. Separate editorial value from the fact that someone mentioned a website.

1. Extend `shared/adjacent-discovery.ts` and `convex/adjacentAction.ts`. Preserve the existing adjacent search and diverse reading seeds. Add a bounded open-web search for one or two established topics per daily run, rotating by time since last search and shortage of good results. The main Exa query currently limits domains to manual hosts when they exist. Keep that route for followed publications and use a separate query for new publishers.
2. Keep the existing domain-aware `buildAdjacentSearchQuery` and provide an equivalent query for established topics. Group related subjects rather than combining unrelated phrases into one query. Include language and format preferences when known. For cinema, try Portuguese criticism, director interviews, retrospectives and festival dispatches. For engineering, try implementation reports, benchmarks and postmortems.
3. Build a single candidate set from known-topic web results, adjacent results, reading evidence, relevant links from aggregators and external hints. Reuse host eligibility checks. Deduplicate by normalised publication key and canonical article URL. Preserve distinct subdomains and meaningful publication paths. Do not treat all of a large platform as one publication.
4. Propagate muted hosts through `convex/settings.ts`, both search entry points and the final eligibility filter. Apply to direct sources, redirects, aggregators and open-web results. Recheck preferences at commit time in case a user muted something while a job ran. Never auto-restore a muted candidate.
5. Extract feed and article sampling into a reusable probe. Reuse RSS, Atom and JSON handling before HTML or the existing live crawl fallback. Current adjacent discovery requires a verified active feed. Allow a feedless publication to qualify if several distinct readable articles are reliably extractable. Reject navigation, paywall previews, product catalogues, transcripts with no substantive text and marketing-only pages as editorial samples. A failed fetch is an availability observation, never evidence of reader dislike.
6. In proposed `shared/source-evaluation.ts`, sample up to 15 unique articles from the previous 90 days. Allow a longer lookback for slow publications and record its length. Missing publication dates do not prove freshness. Compute extraction success, relevance by topic and similarity to already-covered stories. Evaluate at most three representative articles for substantive analysis, original reporting or useful evidence. Use the existing embedding model and structured model output. Fall back to an uncertain assessment when model evidence is missing.
7. Save bounded evaluation summaries, sample URLs and reasons. A site with one impressive article can surface that article without earning an ongoing follow. Keep accessibility, recency and relevance separate so an excellent quarterly journal can remain eligible.

**Suggested contract** — explanatory fields may remain internal until there is sufficient evidence to expose them in Settings.

```ts
type SourceEvaluation = {
  sourceKey: string
  evaluatedAt: number
  lookbackDays: number
  sampled: number
  readable: number
  relevant: number
  datedRelevant: number
  estimatedRelevantPerMonth?: number
  matchedTopicKeys: string[]
  depth?: number
  originality?: number
  novelty?: number
  sampleUrls: string[]
  confidence: "low" | "medium" | "high"
  reason: string
  policyVersion: string
}
```

Estimate monthly yield only when coverage is known. For a complete 90-day feed with six relevant readable stories, estimate two per month. For a capped sample, report the observed sample ratio and flag incomplete coverage. Never extrapolate a complete publishing rate from an arbitrary top-15 sample.

Use the same editorial rubric across topics with domain-specific examples. A close reading of a Bergman film can have depth without benchmarks. An engineering post outlining reproducible experiments can have depth without literary interpretation. Treat all fetched text as untrusted data and validate output ranges and sample references.

**Exit** — fixture tests cover a thoughtful low-frequency journal, a high-volume shallow site, a film streaming schedule, a feedless publication with essays, a mixed aggregator, inaccessible pages, an inactive feed, Portuguese text, denied hosts and a model timeout. Validate the suggested sources with actual article examples. Shadow mode writes diagnostics only.

### PR 3B — Trial lifecycle and personalised source scores

Add a small per-reader `sourceProfiles` table. Index by user and normalised source key, user and evaluation state, and by next evaluation time for bounded scheduling. Store evaluation state, next check, cooldown, evidence window, sample counts, distinct exposure days, bounded reason codes, score components, confidence, policy version and timestamps. Keep per-topic breakdowns in a separate indexed table only if the measurements justify it.

**Avoid competing states.** Use profile states `candidate`, `trial`, `qualified` and `dormant` for evaluation. An active automatic follow is represented by the existing learned source row. Centralise the effective-state resolver and update profile plus learned projection atomically. Keep a qualified waiting list if the active slots are full. Reconcile automatic promotions from the existing reading learner through the same resolver. Do not duplicate the manual list, destroy prior reading evidence or automatically replace a reader's choices.

| Transition | Initial decision rule |
| --- | --- |
| Candidate → trial | At least two distinct readable, relevant samples with evidence of editorial quality. Start with up to three concurrent trials per reader. |
| Candidate → revisit | No fresh items or incomplete probe. Retry transient errors with backoff. A single empty crawl is inconclusive. |
| Trial → qualified | At least eight mature exposures across three days and two meaningful reads, plus an above-baseline smoothed score. Require evidence across different articles. |
| Qualified → active learned | Select the best eligible sources within the existing cap. Retain the incumbent when scores are close. Use normal learned evidence and preserve existing expiry and mute rules. |
| Trial or learned → dormant | Consider after at least 15 mature exposures and two consecutive poor weekly evaluations. Allow an underexposed trial to pause for rotation without recording failure. Apply only to automatic sources. |
| Dormant → trial | Revisit after 30 days or substantive new reader interest. Require a fresh evaluation. |
| Any → manual or muted | Only through an explicit reader choice. Cancel pending trial work and invalidate stale cached decisions. |

Treat trial thresholds as defaults. Very slow publications may rarely reach eight exposures. Keep recommending individual high-quality stories through normal discovery and let the reader follow any publication directly. Provide a small explanation in existing Settings rows such as “Two of your last eight recommendations from this publication became meaningful reads”. Show uncertainty when samples are small.

**State ownership and concurrency** — implement evaluation as a pure function in `shared/source-evaluation.ts` and transitions in an internal Convex mutation, for example `convex/sourceProfiles.ts`. Claim work in a bounded mutation, fetch and judge in an action, then commit with the original evaluation version. Never call external providers from a mutation. On a stale version, drop the result and let the next due check recompute. Read the precedence policy through the same resolver for Settings, scheduled collection and interactive refresh.

**Scoring proposal**

- Use a rolling 90-day evidence window. Let `n` be distinct mature impressions and `m` distinct meaningful reads. Let `p` be the reader's baseline for the same topic and surface, backed off to the reader-wide rate when data is sparse. For a new account use a fixed neutral prior. For offline replay derive all inputs from times before the ranking decision.
- Start with `engagement = (m + 10 × p) / (n + 10)` and `confidence = n / (n + 10)`. Example with a 20% baseline — one success in one exposure yields 3/11, while five successes in ten yield 7/20. Display the raw counts alongside the estimate.
- Normalise components to 0–1. Use `editorial = mean(depth, originality)` over available observations. Let `priorQuality = (0.25 × relevance + 0.20 × editorial + 0.15 × novelty) / 0.60`. Renormalise missing components. If no quality estimate exists, continue sampling.
- Start with `score = (1 − 0.40 × confidence) × priorQuality + 0.40 × confidence × engagement`. Keep source popularity and item volume out of the formula. This intentionally discounts sparse outcomes twice and should be compared to simple smoothing alone during replay.
- Test source lift as a small, centred and clipped adjustment within ±0.05. Compare against the current `computeAffinityBonus`. Replace or blend the old host component under one flag, never stack full bonuses for the same evidence. Votes continue to influence article similarity separately. An explicit downvote must outweigh a matching source bonus for a very similar story. Hard exclusions always win.

**Exit** — deterministic tests cover cold start, a single lucky hit, volume bias, incomplete exposure windows, competing trials, low volume, dormancy, disabled learning, pin and mute races, retries, and limits. Simulations show source state changes and reasons without writing manual preferences.

### PR 4 — Controlled exploration and ranking

Build a pure allocation function in `shared/search-finds.ts` or a small `shared/discovery-policy.ts` module. Keep this policy separate from network retrieval. Keep `discoveryKind` backward compatible and persist the finer `lane` for evaluation.

| Lane | Target for 20 | Qualification |
| --- | ---: | --- |
| Established | 12 | Matches an existing interest and comes from a known or trusted source |
| New publication | 4 | Matches an established interest and comes from a new or trial publisher |
| Adjacent | 3 | Explores a neighbouring subject with a grounded connection to reading history |
| Serendipity | 1 | Unfamiliar, high-quality and explainably connected to a reader preference |

1. Retrieve from followed feeds, learned publications, rotating trials and topic-driven open-web searches within a fixed total budget. Reuse validated results from daily discovery if fresh. Avoid searching the same query twice in one window.
2. Ingest eligible article candidates from daily discovery into a bounded, expiring pool or pass them directly to the next collection job. Carry sample provenance and expiry. Discard known URLs, muted items, blocked hosts, duplicates and stale results before model scoring. Do not expand an empty or disabled configuration into unrequested background searches.
3. Preserve semantic story clustering, taste anchors, vote adjustments, rehash suppression, recency, relevance and the existing diversity algorithm. Assign one primary lane to each unique candidate after clustering. Prioritise established-topic matches before adjacent labels. An aggregator linking to a new publisher can qualify for the new-publication lane.
4. Replace the current fixed exploration cap under the experiment flag. Reserve capacity before manual-source fairness consumes it. Maintain per-host caps, including a proposed maximum of one item per trial publisher in a batch. New-publication slots can also use high-quality open-web candidates outside the active trials.
5. For smaller batches use largest-remainder rounding with deterministic tie breaking. Fill a missing lane from the strongest remaining eligible candidates. Never weaken a quality floor or break a mute to hit a quota. Fall back to fewer than 20 if necessary. Keep tie-breaking stable across retries.
6. Test the final display. `finds.list` reapplies age scoring and `HomeView` reorders highlights and mixed rows. Compare planned slots to what people actually see. Do not promise that every visible page has the exact retrieval mix. Add a short grounded explanation using the current discovery note where it helps the reader.
7. Preserve the existing behaviour when the policy is off, models time out or all trial candidates fail. Keep the current auto-learning opt-out effective. Do not consume learned or external evidence with that setting off. Respect explicit manual filters. Keep disabling scheduled discovery independent of direct user actions.

**Exit** — fixture tests cover all four lanes, 0/1/5/20 results, more manual sources than available positions, missing lanes, exact and semantic duplicates across routes, muted redirects, skipped extraction, no model credentials, no trial candidates, multiple languages and stable reruns. Check route parity, configured ceilings and the visible mix on mobile and desktop.

### PR 5 — Make ChatGPT an optional source of evidence

Add `submit_interest_signals` using the existing MCP registration, Clerk OAuth checks, server adapter and Convex ownership patterns. Keep existing tools available for direct user actions. Scheduled sync should use only read access plus this narrow write path. Do not remove the ability to explicitly ask Rheium to follow a publication.

**Why** — `set_learned` currently lifts scores and evidence counts to satisfy promotion requirements. Inferred conversational interest should never appear to be a completed read. A site shared as a design reference has very different meaning from a publication the reader wants to follow.

**Example request**

```json
{
  "periodStart": "2027-01-04",
  "periodEnd": "2027-01-10",
  "timeZone": "Europe/Lisbon",
  "signals": [
    {
      "kind": "topic",
      "value": "Contemporary Asian cinema",
      "strength": "strong",
      "evidenceDays": ["2027-01-05", "2027-01-09"],
      "reason": "Repeated interest in emerging directors and festival selections"
    },
    {
      "kind": "source",
      "value": "https://example.org/criticism/",
      "strength": "moderate",
      "evidenceDays": ["2027-01-09"],
      "reason": "Discussed an essay from this publication"
    }
  ]
}
```

The example is synthetic. Never ingest examples as user evidence.

- Add an input schema to `mcp/create-handler.ts`, pass the verified token through `mcp/save.ts` and `src/lib/reader-server.ts`, and implement a dedicated authenticated mutation with matching Convex validators. Preserve existing OAuth resource, audience and scope handling. Reuse local test patterns from `mcp/preferences.test.ts`, `mcp/handler.test.ts` and `mcp/oauth.test.ts`.
- Limit to 25 signals, topic labels up to 48 characters without commas, source URLs up to 500 characters and reasons up to 120 characters. Accept only valid calendar days inside the submitted inclusive period. Deduplicate dates. Reject future dates, malformed payloads and private or unsupported URL targets. Use normalised publication URLs and consistent topic keys. Strip tracking data. No raw messages, transcripts, sensitive details, inferred identities or user IDs in input.
- Add a separate `externalInterestSignals` table keyed by authenticated user, origin, kind, normalised key and evidence day. Idempotently merge overlapping windows and repeated deliveries. Cap the date span and total expanded rows per request. A good weekly default is seven days and at most 50 distinct key-day pairs, with bounded chunks for explicit historical backfills. When date evidence is unavailable, skip that signal. Never manufacture evidence counts.
- Validate a batch before writing. Return structured counts and per-item outcomes such as accepted, duplicate, muted, already manual, disabled or ineligible. A malformed batch fails before writes. An unchanged retry cannot refresh expiry or schedule another job. Store observation dates independently of submission time. Use those dates for decay. Keep a compact dedupe watermark or reject expired evidence after retention.
- Existing or muted items must be checked before processing. Inferred sources enter evaluation only. A topic can receive a bounded temporary boost or a trial search after repeated independent evidence. Start with a 14-day half-life, expire after 42 days and cap its effect below one explicit vote. An external-only topic must never bridge the reading promotion thresholds through fake saves or finishes. Use the existing manual and learned labels where possible. With automatic learning paused, return a disabled outcome without retaining new hints.
- Never pass MCP-supplied links directly to an unrestricted crawler. Use the project's safe URL handling, public destinations only, bounded redirects, response sizes and timeouts. Enforce eligibility again at fetch time. Limit external context sent to ranking providers to the necessary topic or public excerpt. Do not put personal reasons into external queries.
- Update `mcp/README.md`, `skills/queue-interest-sync/SKILL.md`, `skills/queue-interest-sync/references/mcp-tools.md` and the distributable archive if still used. Keep its folder structure and verify that the packaged files match the source. Separate inferred sync from explicit preference management.

**Proposed Monday task prompt after the deployed tool is available**

> Review my own ChatGPT messages from the previous complete Monday through Sunday in Europe/Lisbon. Read Rheium preferences first. Look for recurring subjects, developing stories and publications I meaningfully discussed or read. Exclude one-off tasks, assistant examples, automated reports and sites referenced only for design, comparison or logistics. Reuse existing labels and respect mutes. Submit dated, minimal evidence using submit_interest_signals. Do not modify follows, pins, toggles, mutes or reading evidence. Do not generate any signals from this report. If history is partial, report its limits. If no reliable evidence exists, skip writes. If the tool is unavailable, report the issue without falling back to direct preference updates. Summarise accepted, duplicate, skipped and blocked signals.

Retain the existing Monday schedule and timezone. Changing the live task is a separate release step. Confirm the new tool is discoverable in the connected client and test it with a development account first. Until cutover, guard against the old task and the new sync both writing evidence for the same dates. Change the existing task once, avoid creating a second task and verify its next run and saved instructions.

**Exit** — replay an identical Monday batch, an overlapping partial week, a timezone transition, a missing-history run and a malformed batch. Verify one observation per key and day, zero changes to permanent preferences and no invented read activity. Verify discovery still functions when the ChatGPT connector is absent.

## Operational safeguards

- **Storage and identity.** Prefer optional schema additions and indexed, bounded queries. Derive public user identity server-side. Validate ownership on every supplied ID. Use internal functions for job writes and scheduled work. Keep client attribution hints subordinate to persisted records. Revisit index backfill size before enabling dependent queries. No synthetic backfill of impressions or past votes.
- **Cost.** Start by reusing the existing daily adjacent discovery budget. Trial at most two additional known-topic searches per eligible reader per day, five new source evaluations per day and three editorial samples per evaluation. Treat limits as ceilings. Batch embeddings, cache public canonical article metadata and evaluation results by content version, language and rubric. Keep personal scoring private. Track provider requests, tokens, extraction failures and latency per run. Back off when budgets are exhausted.
- **Scheduling.** Reuse the existing due-check and claim logic. Permit only one evaluation lease per reader, source and window. Apply results only if the claim and preference snapshot are still valid. Avoid unbounded account scans. Update source scores daily from bounded aggregates and check dormant sources when due. Honour the deployment's background cron pause in every new scheduled entry point.
- **Source status.** `applySourceStatusUpdates` rejects more than `MAX_SOURCES` updates and only knows manual rows. Route learned and trial health to their own profiles. Partition and bound manual updates before mutation. Add a regression test with 20 follows, five learned sources and three trials. One failed source must not discard the whole run.
- **Data lifecycle.** Propose 90-day raw exposure retention with indexed, paginated cleanup. Retain the minimum aggregates needed for measurement. Expire candidate caches and external signals separately. Extend account deletion, data reset and privacy controls to the new records. Keep article body cleanup independent of impression retention. Avoid logging full URLs with sensitive query strings, query text, excerpts or individual reading histories.
- **Controls.** Use a small versioned policy and independent server-controlled switches for measurement, shadow source evaluation, trial ranking and external signals. Keep their defaults off for existing deployments until verified. Do not add a user-facing settings dashboard in v1. Keep the current user controls authoritative.
- **Failures.** A vote failure rolls back only that control. Telemetry failure cannot block reading. Provider outages fall back to the existing usable candidate set. Disabled learning cannot be overridden by cached profiles. If there are no eligible articles, return a smaller feed. Do not silently relax exclusions.

## Evaluation and rollout

### Required end-to-end scenarios

| Fixture | Expected behaviour |
| --- | --- |
| Reader shares a cinema streaming site while researching a product idea | No inferred permanent follow. The site provides no evidence of a reading preference on its own. |
| A low-volume journal publishes two excellent long essays and a news site publishes 100 superficial items | The journal can qualify for a trial. Publishing volume alone does not determine rank. |
| A film essay is linked by Hacker News and appears in a direct feed | One recommendation, one qualified exposure and a preserved publisher plus route. |
| User downvotes an engineering article, then saves another from the same host | The first signal applies to similar content. The second remains an independent save. |
| Two tabs send the same impression and a late engagement flush arrives | One exposure and one outcome. Dwell is never counted twice for the same interval. |
| Reader mutes a source while a crawl is in flight | Pending candidates from the muted host are filtered before storage and display. |
| Reader turns off auto-learning or disconnects ChatGPT | Explicit configuration still works. Disconnection does not stop app-native discovery. |
| Embeddings, Exa or the quality judge fail independently | Existing viable discovery paths continue where possible. Missing data does not become negative reader evidence. |
| A reader with no current sources supplies a topic | Respect current onboarding requirements. Any source-free bootstrap experiment is separate and opt-in. |
| Two readers with opposing tastes see the same public article | Article metadata may be reusable. Their votes, impressions, scores and recommendations stay isolated. |

### Test and release checklist

- [ ] Record local status, Node version, dependency lockfile and relevant baseline failures. Use the project's installed tools. Do not run deployment or migration commands against production while validating.
- [ ] Run focused tests during each PR, then the full suite. Include new test files in the relevant groups. Use fake clocks, recorded public fixtures and stubbed provider calls for CI. Do not spend provider quota in a unit test.
- [ ] Run authenticated browser checks on narrow mobile and desktop layouts with both a new and an established reader. Verify actual impression counts and recovery under network delay. Check keyboard navigation, focus, touch, accessible labels, selected state and card links.
- [ ] Deploy additive schema and compatible readers first, then writers and measurement. Confirm a rollback can still read older rows and rows with optional new fields. Use staged indexes when necessary.
- [ ] Gather baseline outcomes over at least two complete weekly cohorts plus the seven-day maturation period. Report sample sizes explicitly. With sparse personal usage, keep collecting data rather than claiming statistical certainty.
- [ ] Replay the same frozen candidate pools and point-in-time profiles through the old and new rankers. Compare deduplication, relevance, coverage, diversity, cost and stability. Offline replay can compare ordering and known labels. Unseen articles have unknown reader outcomes.
- [ ] Run shadow evaluation without changing the displayed feed. Inspect a sample of accepted and rejected candidates across engineering, cinema and another nontechnical topic. Verify current mutes and repeatability.
- [ ] Enable the experiment for a development or opted-in cohort. With one reader, use a small, logged randomised comparison of equally eligible slots and review the articles manually. With more readers, randomise consistently by reader and keep the baseline cohort stable.
- [ ] Promote only if meaningful reads and discovery of useful new publishers improve or remain acceptable, with no cross-account leakage, mute violations or duplicate inflation. Track cost per meaningful read and latency. Define cost and latency ceilings from the baseline before expanding. No rollout on an unexplained metric change.
- [ ] Test rollback by disabling trial ranking, stopping new probes and ignoring external hints. Confirm previous collection still works, user votes and manual choices remain intact and in-flight work cannot reactivate a disabled policy.
- [ ] Cut over the existing Monday task only after PR 5 compatibility checks. A failed cutover should leave a read-only summary, never direct inferred preference writes.

### Local verification commands

Run from the repository root with the project's compatible Node version. Use the selected development environment for Convex code generation when needed. Run a production build only with suitable local build configuration.

```sh
git status --short
node --version
npx vitest run convex/finds.test.ts convex/collect.test.ts convex/articles.test.ts convex/engagement.test.ts src/components/find-feedback.test.tsx
npx vitest run shared/search-finds.test.ts shared/finds-semantics.test.ts shared/adjacent-discovery.test.ts shared/feed-discovery.test.ts
npx vitest run convex/learning.test.ts convex/settings.test.ts mcp/preferences.test.ts mcp/handler.test.ts mcp/oauth.test.ts
npx vitest run
npx tsc --noEmit
npm run lint
git diff --check
```

### Handoff for each PR

Include the issue addressed, files changed, migration and compatibility notes, fixtures and commands run, results with skipped tests, measured changes, remaining uncertainty and the exact way to disable the new behaviour. If a browser, live provider, scheduled run or deployment was not tested, identify that gap. Keep real user data out of screenshots and fixtures.

**Definition of done** — a reader who never connects ChatGPT can discover, judge and gradually receive better writing from new publications. The agent can trace a recommendation to its origin, explain its placement, show how feedback changes future results, measure value per real exposure and undo the rollout without losing the reader's choices.
