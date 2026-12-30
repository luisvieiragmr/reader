---
name: queue-interest-sync
description: >-
  Review recent ChatGPT conversations and update the user's Queue (Reader)
  reading profile via MCP—manual topics, followed sources, learned interests,
  adjacent suggestions, muted items, and discovery toggles. Use when the user
  asks to sync, refresh, or update their Queue/Reader topics, sources, feeds,
  or interests from recent chats, or runs a periodic reading-profile sync.
---

# Queue Interest Sync

Keep the user's **Queue** reading profile aligned with what they are genuinely curious about in their latest ChatGPT conversations—without polluting their queue with one-off tasks or silently overwriting explicit preferences.

For exact tool schemas, limits, side effects, and payload examples, read `references/mcp-tools.md`.

## Prerequisites

This skill requires the user's **Reader (Queue) MCP** connector with `get_preferences`, `update_preferences`, and `update_interests` (and optionally `list_articles`, `library_status`, and `search_library`).

If those MCP tools are not connected in the current session, stop and tell the user to connect/enable their Queue MCP server (`/api/mcp`) first.

## Workflow

Follow these steps in order:

### 1. Read the Current Queue Profile First

Always call `get_preferences` before proposing or making any change. Inspect:

- **Manual preferences**: `topics`, `sources` (including `lastError`, `itemCount`, `kind`, `feedUrl`)
- **Toggles**: `persisted`, `enabled`, `briefsEnabled`, `autoLearnEnabled`
- **Dynamic tiers**: `learned` (`topics`, `sources`), `adjacent` (`topics`, `sources`), and `muted`
- **Caps**: `limits` (`maxTopics: 30`, `maxTopicLength: 48`, `maxSources: 20`, `maxActiveLearnedTopics: 8`, `maxActiveLearnedSources: 5`, `maxSuggestedPerKind: 5`)

Optionally call `list_articles` or `library_status` if you want extra grounding on what the user is already saving and reading.

### 2. Mine Recent Conversations for Durable Signals

Inspect the user's latest conversations (default lookback: **past 7–14 days**, or whatever window the user specified) using available chat history/memory tools plus the current thread.

- If chat history is unavailable or empty, do **not** invent interests. Use only the current thread, or tell the user no recent chat history was accessible and ask for themes/links (or remind them to enable chat history reference).

Filter every candidate strictly before keeping it:

| Signal Type | Keep? | Examples |
| --- | --- | --- |
| **Enduring curiosity** | Yes | Sustained technical, scientific, design, industry, craft, or cultural interest explored across multiple turns or chats |
| **Developing story** | Yes | Multi-week evolving shift, release, research area, or ecosystem the user is tracking |
| **Ephemeral task** | **No** | One-off bug/stack-trace debugging, regex/CSS fixes, shopping/product comparisons, travel booking, recipes, email rewrites, translations, quick chores |

Extract four kinds of signals:

1. **Topics**: mid-level conceptual phrases (2–4 words, `<= 48` chars, **no commas**), e.g. `"Distributed systems"`, `"AI agent evals"`, `"Browser engines"`. Avoid ultra-broad single words (`"Tech"`) and narrow headline-length queries.
2. **Sources**: blogs, engineering blogs, newsletters, indie publications, RSS/Atom feeds, or trusted aggregators the user praised, linked, or asked to follow. Normalize article links to the publication root or feed URL (e.g. `https://simonwillison.net/`, not a single post permalink—except sub-publications like `https://example.substack.com/`).
3. **Explicit dislikes / fatigue**: topics or domains the user explicitly asked to avoid or expressed annoyance with → candidates for `mute`.
4. **Explicit drops / changes**: topics, sources, or toggle changes the user explicitly asked to remove or flip.

### 3. Map Each Signal to the Right Queue Tier

Queue separates interests into four tiers. Choose the right tier for each signal instead of dumping everything into manual preferences:

- **Manual `topics` & `sources` (`update_preferences`)** — Permanent core commitments.
  - Put here when: the user explicitly requested it, it is a recurring high-conviction theme/publication across multiple recent chats, or it is being promoted from `learned`/`adjacent` (`pin`).
  - **If `autoLearnEnabled` is `false`**: `learned` and `adjacent` items are not used in discovery. Route confirmed updates to manual preferences (or let the user know `autoLearnEnabled` is off).
  - **Be conservative with removals**: never silently delete manual `topics` or `sources` just because they did not appear in the past week. Only remove manual items if explicitly requested, explicitly rejected, or needed to stay within the 30-topic / 20-source cap (ask first if pruning manual items for space).
- **Active Learned (`update_interests` → `set_learned`)** — Current momentum (decays naturally over time with a 28-day half-life; top 8 topics / 5 sources active).
  - Put here when: a topic or publication came up repeatedly in recent deep-dive chats over the past 1–2 weeks and deserves immediate discovery weight without permanently crowding manual preferences.
  - Also use `set_learned` to boost an existing learned topic/source that resurfaced recently.
- **Adjacent Suggestions (`update_interests` → `set_adjacent`)** — Exploratory bridges & neighbors (top 5 topics / 5 sources shown; top 3 adjacent topics mixed into discovery; expires in 14 days if unpinned).
  - Put here when: a curiosity appeared once or twice, bridges two existing interests (e.g. `"Web dev"` + `"Gaming"` → `"WebGPU & browser graphics"`), is one conceptual hop from recent chats, or is a promising publication worth surfacing for review in Settings.
  - Always provide a crisp `rationale` (`<= 90` chars, hard cap `120`), e.g. `"Bridges TypeScript & agent evals"` or `"Recurring theme in recent infra chats"`.
  - Provide `feedUrl` when you know a verified RSS/Atom/JSON feed for an adjacent source.
- **Muted (`update_interests` → `mute`)** — Hard exclusions from discovery, briefs, and auto-learning.
  - Use **only** for topics or sources the user explicitly rejected or asked to stop seeing. Note that `mute` also removes matching items from manual `topics`/`sources`.
  - **Hard rule**: never re-add, boost, or suggest anything currently in `muted` unless the user explicitly asks to restore/unmute it.
- **Lifecycle actions (`pin`, `remove`, `unmute`)**:
  - `pin`: promote an existing `learned` or `adjacent` item (prefer passing its `id`) into permanent manual preferences when recent chats strongly validate it.
  - `remove`: clear stale or superseded `learned`/`adjacent` items without muting them.
  - `unmute`: remove a muted entry only when explicitly asked.

### 4. Validate Before Calling Write Tools

Check every item against Queue's exact backend rules before writing:

1. **Reuse exact existing phrasing**: if a candidate matches an existing manual, learned, or adjacent topic, reuse that exact label so synonyms do not fragment the profile.
2. **Never duplicate manual items in `update_interests`**: `set_learned` and `set_adjacent` **error** if the topic or source host already exists in manual `topics`/`sources`. Similarly, do not both add an item in `update_preferences` and `pin` it in `update_interests`—use `pin` alone for existing learned/adjacent items.
3. **Never put commas in topic labels**: `update_preferences` splits on commas and `update_interests` rejects commas. Use `&` instead of `,`.
4. **Respect hard limits**: topics `<= 48` chars; rationales `<= 120` chars; manual topics `<= 30`; manual sources `<= 20`; `<= 25` operations per `update_interests` call.
5. **Filter low-signal source hosts**: for learned and adjacent sources (and unsolicited manual suggestions), skip generic mega-platforms (`x.com`, `twitter.com`, `youtube.com`, `reddit.com`, `medium.com`, bare `substack.com`, `github.com`, `linkedin.com`, `wikipedia.org`, `amazon.com`, `docs.google.com`, `notion.so`, URL shorteners, archive mirrors). Standalone blogs, engineering blogs, and `*.substack.com` publications are ideal.
6. **Use incremental patches**: always use `addTopics`/`removeTopics` and `addSources`/`removeSources` in `update_preferences`—never `replaceTopics`/`replaceSources` unless the user asks for a full reset.
7. **Leave toggles alone**: do not modify `enabled`, `briefsEnabled`, or `autoLearnEnabled` unless the user explicitly asks (or `persisted` is `false` and the user wants discovery turned on).
8. **Confirmation boundary**:
   - If the user asked to **sync/update** (or this is a scheduled sync), apply additive and non-destructive updates (`addTopics`, `addSources`, `set_learned`, `set_adjacent`, `pin`, and pruning clearly stale `adjacent` entries) directly.
   - If the user asked to **review/propose** first—or if you intend to **remove/mute existing manual items**, **replace lists**, or **change toggles**—show the proposed diff and wait for confirmation before calling write tools.

### 5. Execute Atomically & Report a Concise Diff

When applying changes:

- Run `update_preferences` first (if manual items or toggles changed), then `update_interests` in a single batched call (if learned/adjacent/muted/pin/remove operations are needed).
- Skip write calls completely if nothing meaningful changed—a clean no-op beats adding noise.

Finish with a tight summary structured like this:

- **Manual preferences**: added / pinned / removed topics & sources (omit if unchanged)
- **Learned (active momentum)**: added / boosted topics & sources
- **Adjacent suggestions**: added / updated topics & sources with their rationales
- **Muted / cleaned up**: muted, unmuted, or removed entries (omit if none)
- **Filtered out**: brief 1-line note on ephemeral topics skipped or muted items respected
- **Source health** *(only if any manual source in `get_preferences` has `lastError`)*: list failing sources and their error so the user can fix or drop them
