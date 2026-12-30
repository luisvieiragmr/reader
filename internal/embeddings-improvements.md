# Queue — Improvements Unlocked by Chunking & Embeddings

Now that Phase 1 (QMD-inspired scored-breakpoint chunking, `text-embedding-3-small` 1024d vectors, hybrid BM25 + vector RRF search, doc-level embeddings, and precomputed `related` links) is built and backfilled on dev, the rest of Queue can build directly on top of `searchChunks`, `documentEmbeddings`, and `indexingJobs`.

This document catalogs every concrete improvement now possible across the app, grouped by **immediate quick wins**, **core feed/editorial pipelines**, **reader & highlight workflows**, and **retrieval/ops hardening**, with exact file targets and cost/effort notes.

---

## 0. What Is Already Live (Phase 1 Foundation)

Everything below is already shipped in the codebase and populated on dev (`dev:scintillating-canary-582`: 72 docs + 1 highlight, 638 chunks, 62 docs with precomputed `related` links):

| Layer | Location | What's Ready to Reuse |
|---|---|---|
| Chunk index | `convex/schema.ts` (`searchChunks`) | Scored-breakpoint markdown chunks (~550 tok, 15% overlap), `anchorText`, `heading`, `startOffset`/`endOffset`, Convex BM25 (`search_text`) + 1024d vector index (`by_embedding`) scoped via `scopeKey` (`${userId}:${collection}`). |
| Document embeddings | `convex/schema.ts` (`documentEmbeddings`) | Mean-pooled L2-normalized 1024d doc vector per article/brief/magazine piece + precomputed top-5 `related` links (`api.searchIndex.getRelatedArticles`). |
| Durable indexing queue | `convex/searchIndex.ts`, `convex/searchAction.ts`, `convex/crons.ts` | SHA-256 content-hash dedup, automatic hooks on article/bookmark/brief/magazine/highlight writes & deletes, 1-min background cron + instant kick. |
| Hybrid retrieval engine | `shared/hybrid-search.ts` | RRF (`k=60`, 2× original query weight, top-rank bonus), typed `lex`/`vec`/`hyde` sub-queries, `blendWithReranker()` (position-aware 75/25 → 60/40 → 40/60 — ready for a reranker), provenance context strings, snippet extraction. |
| Surfaces upgraded | `src/components/chrome/search-palette.tsx`, `src/lib/chat-agent.ts`, `mcp/create-handler.ts`, `src/app/api/library/*` | Hybrid `Cmd+K` search, Chat `searchQueue` + `readArticle` line-slice tool, MCP `search_library` / `get_article` / `library_status`. |

---

## 1. Quick Wins (Zero New Indexing Required)

These plug straight into data that is **already computed and stored** in Convex.

### 1.1 Reader Footer: "Related in your library" (Done)
- **Shipped:** Rendered at the end of an article in `src/components/reader-view.tsx` (matching `BriefProvenanceFooter` rather than a side-panel tab), hydrated on SSR via `src/app/(app)/read/[id]/page.tsx` + `readRelatedArticles` and updated reactively via `api.searchIndex.getRelatedArticles`. Deduplicates against brief provenance support articles and filters out deleted targets.
- **Open extension:** Right now `related` only includes `saved`, `bookmark`, `brief`, and `magazine` docs (`origin: "found"` is skipped). If desired, we can also index active `finds` (either into a dedicated `find` collection or doc-level only) so related articles include unread Home finds and opening a find shows related library items.

### 1.2 Jump-to-Passage from Search & Chat (`?anchor=`)
- **Why:** Every chunk in `searchChunks` already stores `anchorText` (and `startOffset`/`endOffset`), and `src/lib/highlight-anchoring.ts` already implements `resolveHighlightRange()` with flexible whitespace matching + scroll/flash helpers. Currently clicking a search result opens the top of the article.
- **What to build:**
  - Include `?anchor=<encoded-anchorText>` in chunk-hit `href` values from `convex/searchAction.ts` (`buildResultHref`) and Chat `searchQueue` citations in `src/components/chat-view.tsx`.
  - In `src/components/reader-view.tsx` and `src/components/magazine-reader.tsx`, read `?anchor=` on mount (when `?highlight=` isn't present), resolve the range via `resolveHighlightRange()`, smooth-scroll into view, and trigger a brief highlight flash.
- **Cost / Effort:** Zero API cost · Small.

### 1.3 Save-Time Related Context & Near-Duplicate Hints
- **Why:** When saving a new link or text via the web form, Safari extension, or MCP, users often don't remember they already saved a closely related essay or highlighted the same argument months ago.
- **What to build:**
  - After saving in `src/app/api/articles/route.ts`, `src/app/api/extension/articles/route.ts`, and `mcp/save.ts` (`save_article` / `save_text_article`), optionally run a fast vector check against `documentEmbeddings` (or return top 2–3 related items after indexing kicks).
  - Surface a subtle toast/note in the UI (e.g. *"Similar to 2 items in your library"*) and include `related` items in MCP `save_article` responses so external AI agents immediately see existing library context.
  - Flag high cosine matches (≥ 0.92 with a different URL) as likely syndicated reposts / near-duplicates.
- **Cost / Effort:** ~1 embedding query (`<$0.00001`) · Small–Medium.

### 1.4 Auto-Index Read `found` Articles
- **Why:** `collectionForArticleOrigin()` in `convex/searchIndex.ts` currently returns `null` for `origin === "found"` so unclicked Home feed items don't bloat the index. However, if a user actually reads a `found` article from Home without explicitly clicking "Save", it never becomes searchable or linked in `related`.
- **What to build:**
  - In `convex/engagement.ts` (`record`), once an article with `origin === "found"` crosses meaningful engagement (e.g., `maxProgress >= 25` or `dwellMs >= 15_000`), enqueue it into `indexingJobs` (either under a dedicated `read` collection or indexed once promoted/engaged).
  - Keeps unread feed noise out of the index while ensuring anything the user actually read is recallable in `Cmd+K` and Chat.
- **Cost / Effort:** Negligible · Small.

### 1.5 Additional MCP Progressive-Disclosure Tools
- **Why:** `mcp/create-handler.ts` now exposes `search_library`, `get_article`, and `library_status`, matching most of QMD's MCP surface, but agents synthesizing across multiple saved pieces still have to issue sequential `get_article` calls and cannot traverse the `related` graph directly.
- **What to build:**
  - `get_articles` (QMD `multi_get` equivalent): fetch bounded line slices or headers/summaries of up to 5–8 article IDs in one tool call with a total byte/line budget.
  - `related_articles`: given an `articleId` or `magazinePieceId`, return precomputed `related` documents + optionally matching highlights from `searchChunks` (`collection: "highlight"`).
- **Cost / Effort:** Zero LLM/embedding cost · Small.

### 1.6 Indexing Status & Re-Index Controls in Settings
- **Why:** `GET /api/library/status` and `api.searchIndex.libraryStatus` already expose document/chunk counts, pending/failed jobs, and unindexed backlog, but there is no UI visibility or manual trigger.
- **What to build:**
  - Add a compact "Library Search Index" section in `src/components/settings-view.tsx` showing indexed doc/chunk counts by collection, pending/failed job badges, and a "Sync / Backfill index" button calling a server route backed by `triggerLibraryBackfill`.
- **Cost / Effort:** Zero ongoing cost · Small.

---

## 2. Home Feed (`finds`), Interest Learning & Adjacent Discovery *(Implemented)*

Section 2 is now implemented end-to-end via `shared/finds-semantics.ts`, `shared/search-finds.ts`, `convex/finds.ts`, `convex/collect.ts`, `src/lib/reader-server.ts`, `shared/adjacent-discovery.ts`, `convex/learning.ts`, `shared/interest-learning.ts`, and `convex/learningAction.ts` (plus `discoveryNote` display in `src/components/home-view.tsx` & `src/components/article-row.tsx`):

- **2.1 Multi-anchor personal taste profile + negative feedback vectors (Done):** `api.finds.tasteProfile` / `internal.finds.tasteProfileForUser` loads highlights (`searchChunks`), finished/saved `documentEmbeddings`, dismissed finds, and dismissed briefs. `compressPositiveAnchors()` clusters positive anchors into multi-topic exemplars, and `scoreCandidateSemantics()` scores best-anchor resonance minus dismissed/muted negative penalties.
- **2.2 Full-pool semantic pre-ranking before `gpt-5.4-mini` (Done):** `searchFindsDetailed()` embeds all raw candidates + text negative anchors in one batched `embedMany` call and pre-ranks the full pool down to a single 50-item `gpt-5.4-mini` batch (`selectLlmCandidatesSemantic()`, preserving per-source fairness + ~10 intermediate-novelty wildcards).
- **2.3 Cross-source semantic story deduplication & true `crossSourceBonus` (Done):** `clusterStoryDuplicates()` merges cross-source duplicate coverage at cosine ≥ 0.78 (calibrated for `text-embedding-3-small` 1024d, skipping tiny stub titles), picks the strongest primary source, and merges `sourceUrls` / cluster size into `crossSourceBonus`.
- **2.4 Already-read rehash suppression & grounded follow-up `discoveryNote` (Done):** Candidates ≥ 0.74 against recent 30-day reads/highlights are suppressed; genuine follow-ups (0.46–0.73, notes at ≥ 0.48) get boosted and annotated (`Connects to your highlight in "…"` / `Follows up on "…"`), now visible in Home `ArticleRow`.
- **2.5 MMR feed diversity & intermediate-novelty adjacent discovery (Done):** `rankFinds()` uses `selectWithMmr()` (`λ = 0.78`) and targets the 0.30–0.44 intermediate-novelty band for explore slots. `loadForAdjacentExpansion` & `discoverAdjacentSourcesAndArticles` select cluster-diverse Exa `findSimilar` seeds (`selectDiverseSeedsByEmbedding`) and filter semantic duplicate hypotheses (`cosine ≥ 0.74`).
- **2.6 Semantic interest learning (Done):** `loadForExtraction` extracts the 2 most central chunks (`pickRepresentativeChunks`) for `buildInterestExtractionPrompt()`, and `extractArticleInterests()` runs `canonicalizeExtractedTopicsSemantic()` (`cosine ≥ 0.74`) to merge near-synonym topics onto existing canonical labels and within the same batch.

---

## 3. Research Briefs & Weekly Friday Magazine

Both editorial features currently feed their LLMs recency-capped lists of **titles + 180–240 character excerpts** and deduplicate topics by string slugs.

### 3.1 Passage- & Highlight-Grounded Research Briefs
- **Where:** `convex/research.ts`, `convex/researchAction.ts`, `shared/research-infer.ts`, `shared/research-search.ts`, `shared/research-signals.ts`
- **Improvements:**
  - **Real "already covered" baseline:** Once a brief subject is inferred, run hybrid search over `searchChunks` (including `highlight` and older archive articles) to pull the top 8–12 passages the user already has in their library. Pass those actual passages—not 180-char stubs—so the brief skips basics the user already knows and builds directly on their prior reading & highlights.
  - **Semantic brief deduplication:** Compare candidate brief subjects against embeddings of prior and dismissed briefs (cosine ≥ 0.80) instead of relying solely on normalized slug matching.
  - **Embedding-cluster thread & `cross_pollination` detection:** Cluster recent reading + highlights by vector similarity to automatically spot recurring threads across weeks and bridge two distinct clusters for `cross_pollination` briefs.
  - **Back-reference citations:** Link claims in generated briefs directly to the user's own saved articles/highlights via `?anchor=` deep links.

### 3.2 Weekly Friday Magazine Upgrades
- **Where:** `convex/magazine.ts`, `convex/magazineAction.ts`, `shared/magazine-curation.ts`
- **Improvements:**
  - **Full-library curation beyond the 24-article window:** Instead of scanning only the latest 24 articles / 16 finds / 10 highlights with 180-char excerpts, cluster the week's vectors to identify 3–5 authentic issue themes and retrieve representative passages for each piece.
  - **Thematic Marginalia:** Instead of pulling the 6 most recent highlights regardless of topic, pick highlights from `searchChunks` (`collection: "highlight"`) that semantically resonate with the issue's lead essays.
  - **"From the Vault" resurfacing:** Use the week's lead-essay centroids to pull 1–2 older saved articles or highlights (>30 days old, cosine 0.65–0.85) that unexpectedly connect to this week's reading.
  - **Issue diversity & past-issue anti-overlap:** Use MMR across sections within an issue and check against `documentEmbeddings` (`collection: "magazine"`) from the last 4 issues so the magazine doesn't repeat the same angle two Fridays in a row.

---

## 4. Reader, Highlights & Chat Deep Features

### 4.1 Highlight-Triggered Cross-Article Resonance
- **Where:** `src/components/highlight-popover.tsx`, `src/components/reader-highlights-panel.tsx`, `src/components/reader-view.tsx`
- **What to build:**
  - When a user clicks an existing highlight (or creates a new one), query `searchChunks` (`collection: "highlight"` + all collections, excluding the current article) for the top 3 resonant highlights or passages across the library.
  - Show a compact *"Echoes in your library"* drawer under the highlight with jump-to-passage links.

### 4.2 Semantic Highlight Organization in `/saved?tab=highlights`
- **Where:** `src/components/saved-highlights-section.tsx`
- **Problem today:** Highlights can only be filtered by color in reverse chronological order.
- **What to build:**
  - Add a **semantic search input** scoped to `collections: ["highlight"]` so users can search highlights by concept (*"compounding feedback loops"*, *"why teams slow down"*).
  - Add an optional **"Group by theme"** view that clusters highlight vectors into clean topic groups (using lightweight cosine clustering over the user's highlight embeddings) instead of a flat date stream.

### 4.3 In-Reader "Ask About This Article / PDF"
- **Where:** `src/components/chrome/reader-side-panel.tsx`, `src/components/reader-view.tsx`, `src/app/api/chat/route.ts`, `src/lib/chat-agent.ts`
- **Why:** Long essays and PDFs parsed by `src/lib/extract-pdf.ts` are tedious to scan linearly, and pasting whole documents into chat blows context budgets.
- **What to build:**
  - Add an `"Ask"` tab in the Reader side panel (or a one-click *"Ask in Chat"* button scoped to the current `articleId` / `magazinePieceId`).
  - Scope `searchChunks` retrieval to that single `sourceKey` (+ optional toggle to *"also search rest of library"* for cross-referencing), returning grounded answers with `?anchor=` links straight to the exact paragraph in the open document.

### 4.4 Richer Multi-Source Chat Synthesis
- **Where:** `src/lib/chat-agent.ts`, `src/components/chat-view.tsx`
- **What to build:**
  - Give the Chat agent a `findRelated` tool (backed by `documentEmbeddings` + vector search) so queries like *"What else in my library agrees or disagrees with this essay?"* or *"Synthesize my highlights on X over the last 3 months"* work cleanly in 1–2 tool calls.
  - Render inline passage jump links (`?anchor=`) and highlight badges in Chat tool-result cards.

---

## 5. Retrieval Quality, Scale & Operational Hardening

### 5.1 Optional Cross-Encoder Reranker (QMD Stage 3)
- **Where:** `convex/searchAction.ts`, `shared/hybrid-search.ts`
- **Why:** `blendWithReranker()` (QMD's position-aware blend: 75/25 for ranks 1–3, 60/40 for ranks 4–10, 40/60 for ranks 11+) is already written and unit-tested in `shared/hybrid-search.ts`, currently waiting for an external reranker provider.
- **What to build:**
  - In `mode: "hybrid"` (used by Chat and MCP `search_library`; keep `Cmd+K` on fast RRF for low latency), optionally send the top 20 RRF candidates to **Cohere Rerank 3.5** or **Voyage `rerank-2.5-lite`** (gated on env var, graceful fallback to pure RRF if unset or timed out).
  - Cache rerank scores keyed by `(queryHash, chunkContentHash)` to avoid paying twice for repeated queries.
- **Impact:** Noticeable precision boost on complex conceptual / multi-clause questions in Chat and MCP while preserving sub-300ms `Cmd+K` speed.

### 5.2 Automatic Reciprocal `related` Link Refresh on New Saves
- **Where:** `convex/searchIndex.ts`, `convex/searchAction.ts`
- **Current state:** `internal.searchAction.refreshRelatedAll` already recomputes all `related` links after a cold backfill with zero OpenAI calls, but on incremental saves, newly saved Article B links back to older Article A without updating Article A's `related` array until `refreshRelatedAll` runs.
- **Fix:**
  - Whenever `replaceSourceChunks` writes top-5 `related` links for Doc B, check those 5 target docs in `documentEmbeddings`: if Doc B's similarity beats their 5th-best (or they have `< 5` links), insert Doc B symmetrically in the same mutation (or schedule `refreshRelatedAll` nightly).

### 5.3 Cursor-Paginated Backfill (Already Built for `backfillAll`)
- **Where:** `convex/searchIndex.ts`, `convex/searchAction.ts`
- **Current state:** `backfillAll` / `backfillReport` already paginate across the full database, while the per-user `enqueueBackfill` mutation still uses fixed `.take(...)` slices (`120` articles per origin / `150` highlights / `60` magazine pieces). If wiring a user-facing Settings re-index button (`1.6`), paginate per-user backfill too for libraries >300 docs.

### 5.4 Sync Latest Dev Fixes & Deploy/Backfill Production
- **Dev check:** Re-push `convex/searchAction.ts` if any local edits since the last `npx convex dev --once` haven't been pushed (e.g., `?highlight=` deep link on magazine highlights).
- **Production checklist** (requires explicit approval before touching prod):
  1. Ensure `OPENAI_API_KEY` is configured on the prod Convex deployment (`npx convex env list --prod`).
  2. Deploy updated schema & functions (`npx convex deploy`).
  3. Run backfill (`npx convex run --prod searchAction:backfillAll '{}'`).
  4. Verify via `libraryStatus` that `pendingJobs === 0`, `failedJobs === 0`, and `unindexedEstimate === 0`.

---

## 6. Suggested Priority Roadmap

| Priority | Initiative | User-Visible Impact | Effort | Incremental Cost |
|---|---|---|---|---|
| **P0** | **Reader "Related" footer** (`1.1`, done) + **Jump-to-passage `?anchor=`** (`1.2`) | Immediate daily payoff from data already in Convex | Small | \$0 |
| **P0** | **Auto-index read `found` articles** (`1.4`) + **Reciprocal `related` links** (`5.2`) | Keeps the knowledge graph complete & bidirectional | Small | Negligible |
| **P1** | **Home `finds` semantic pre-ranking, taste/negative anchors, story dedup, rehash suppression, MMR, adjacent seeds & semantic learning** (`2.1`–`2.6`, done) | Dramatic Home feed relevance & diversity jump; cuts LLM judge token cost | Medium | ~\$0.0005 / refresh (net savings vs LLM judge) |
| **P1** | **Save-time related context & near-duplicate alerts** (`1.3`) + **MCP `get_articles` / `related_articles`** (`1.5`) | Makes saving & external AI agents immediately library-aware | Small | <\$0.00001 / save |
| **P2** | **Passage-grounded Research Briefs & semantic brief dedup** (`3.1`) | Eliminates redundant briefs; grounds research in your actual highlights & archive | Medium | Negligible |
| **P2** | **Weekly Magazine thematic Marginalia, MMR diversity & "From the Vault"** (`3.2`) | Turns Friday Magazine into a cohesive synthesis of new + archive reading | Medium | Negligible |
| **P2** | **Highlight resonance & semantic `/saved?tab=highlights` search/clustering** (`4.1`–`4.2`) | Turns highlights from a chronological list into a connected idea graph | Medium | \$0–negligible |
| **P3** | **In-Reader "Ask about this article/PDF"** (`4.3`) + **Settings index health UI** (`1.6`) | Scoped reading assistant + operational transparency | Medium | Per-chat LLM cost |
| **P3** | **Optional cross-encoder reranker** (`5.1`) + **Cursor-paginated backfill** (`5.3`) | Top-tier retrieval precision & scale-ready indexing for 1,000+ doc libraries | Small–Medium | ~\$0.001 / hybrid search (reranker) |
