# Reader (Queue) MCP Tool Reference

Reference for the Queue MCP server (`/api/mcp`, Clerk OAuth with `profile` scope).

## Core Preference & Interest Tools

### `get_preferences`

Read-only snapshot of the user's complete Queue profile. Call this first on every sync.

- **Arguments**: `{}`
- **Returns**:
  ```json
  {
    "persisted": true,
    "topics": ["Distributed systems"],
    "sources": [
      {
        "url": "https://jvns.ca/",
        "host": "jvns.ca",
        "kind": "publication",
        "feedUrl": "https://jvns.ca/atom.xml",
        "lastFetchedAt": 1735000000000,
        "itemCount": 12
      }
    ],
    "enabled": true,
    "briefsEnabled": true,
    "autoLearnEnabled": true,
    "nextRunAt": 1735014400000,
    "learned": {
      "topics": [{ "id": "...", "kind": "topic", "label": "SQLite", "status": "active", "score": 4.0, "evidenceCount": 3, "distinctDays": 2, "lastSeenAt": 1735000000000 }],
      "sources": []
    },
    "adjacent": {
      "topics": [{ "id": "...", "kind": "topic", "label": "Browser engines", "origin": "adjacent", "rationale": "One hop from Web dev", "status": "suggested", "score": 1, "evidenceCount": 0, "distinctDays": 0, "lastSeenAt": 1735000000000 }],
      "sources": []
    },
    "muted": [],
    "limits": {
      "maxTopics": 30,
      "maxTopicLength": 48,
      "maxSources": 20,
      "maxActiveLearnedTopics": 8,
      "maxActiveLearnedSources": 5,
      "maxSuggestedPerKind": 5
    }
  }
  ```

### `update_preferences`

Atomic update to manual `topics`, manual `sources`, and boolean toggles. Returns the refreshed full preferences profile.

- **Arguments** (provide at least one):
  - `addTopics?: string[]` — append manual topics (`1..48` chars each, max 30 total)
  - `removeTopics?: string[]` — remove matching manual topics (case-insensitive & normalized)
  - `replaceTopics?: string[]` — replace all manual topics (**cannot** be combined with `addTopics`/`removeTopics`)
  - `addSources?: string[]` — add publication/feed URLs or bare domains (max 20 total; normalized to `https://<host>...` with `www.` stripped)
  - `removeSources?: string[]` — remove sources by exact URL, or pass a root domain (e.g. `"example.com"`) to remove all sources on that host
  - `replaceSources?: string[]` — replace all manual sources (**cannot** be combined with `addSources`/`removeSources`)
  - `enabled?: boolean` — automatic article discovery toggle
  - `briefsEnabled?: boolean` — automatic research briefs toggle
  - `autoLearnEnabled?: boolean` — automatic reading learning & adjacent discovery toggle
- **Important side effects**:
  - Adding a manual topic or source automatically deletes any matching `learned`, `adjacent`, or `muted` row in `learnedInterests` so entries stay deduplicated.
  - Changing manual topics or sources while `enabled: true` immediately triggers a fresh discovery collection.
  - Strings containing commas in `addTopics`/`replaceTopics` are split into multiple topics—avoid commas inside a single topic label.

### `update_interests`

Atomic batch mutation over `learned`, `adjacent`, and `muted` entries.

- **Arguments**:
  - `operations`: ordered array of `1..25` objects:
    - `action`: `"set_learned" | "set_adjacent" | "pin" | "mute" | "unmute" | "remove"`
    - `id?`: existing interest ID from `get_preferences`
    - `kind?`: `"topic" | "source"` (required when targeting by `value` instead of `id`)
    - `value?`: topic phrase (`<= 48` chars, **no commas**) or source URL/domain (`<= 500` chars)
    - `feedUrl?`: optional RSS/Atom/JSON feed URL when `kind` is `"source"`
    - `rationale?`: optional short explanation (`<= 120` chars; ideal `<= 90` chars), especially for `set_adjacent`
- **Action semantics & validation gotchas**:
  - Every operation must provide either `id` **or** both `kind` and `value`.
  - **`set_learned`**: adds or boosts an active learned item (`status: "active"`), automatically scoring it above the active floor so it surfaces immediately. **Throws an error if the topic or source host is already in manual preferences.**
  - **`set_adjacent`**: adds or updates an adjacent suggestion (`status: "suggested"`). **Throws an error if already in manual preferences.** Unpinned suggestions expire after 14 days.
  - **`pin`**: promotes an existing `learned` or `adjacent` item into manual `topics` or `sources` and deletes the `learnedInterests` row. **Throws if the item does not exist in `learnedInterests` or if manual caps (30 topics / 20 sources) are full.**
  - **`mute`**: marks an existing or brand-new topic/source as `status: "muted"` AND automatically removes it from manual `topics`/`sources` if present.
  - **`unmute`**: deletes a currently muted row so it can be learned or added again. **Throws if not currently muted.**
  - **`remove`**: deletes a `learned`, `adjacent`, or `muted` row cleanly without muting it. **Throws if not found.**
  - **Muted guard**: `set_learned`, `set_adjacent`, and `update_preferences` (`addTopics`/`addSources`) will override or delete a matching `muted` row if targeted explicitly—always check `muted` from `get_preferences` first and skip muted items unless the user explicitly asked to restore them.
  - **Do not double-promote**: either promote an existing learned/adjacent item with `pin` in `update_interests`, or add a brand-new item via `update_preferences`—never both in the same sync (calling `update_preferences` first deletes the `learnedInterests` row, causing a subsequent `pin` by `id` to fail).
  - **No commas**: `kind: "topic"` with a comma in `value` throws `"Provide one topic per operation."`
  - **Immutable key by ID**: when passing `id` to `set_learned`/`set_adjacent`, you cannot change the normalized topic key or source host; use `remove` + create a new entry instead.
  - **Returns**: `{ applied: [...], preferences: <refreshed profile> }`.

## Optional Grounding Tools (Read-Only)

Use selectively if extra library context helps calibrate updates:

- `library_status` (`{}`): counts of indexed documents (`saved`, `bookmark`, `brief`, `magazine`, `highlight`), active topics, learned topics, and top sources.
- `list_articles` (`{}`): up to 100 most recent articles in the user's queue.
- `search_library` (`{ query?, searches?, collections?, limit? }`): hybrid BM25 + semantic search over saved articles, X bookmarks, briefs, magazine essays, and highlights.

## Hard Limits Summary

| Resource | Limit |
| --- | --- |
| Manual topics | 30 total, `<= 48` chars each, no commas |
| Manual sources | 20 total, valid `http(s)` URL or domain |
| Active learned topics | Top 8 by score used in discovery |
| Active learned sources | Top 5 by score used in discovery |
| Adjacent suggestions | Top 5 topics + top 5 sources shown (top 3 topics mixed into discovery) |
| `rationale` length | `<= 120` chars (target `<= 90`) |
| `update_interests` batch size | 1 to 25 operations per call |

## Low-Signal Hosts to Skip for Learned & Adjacent Sources

Avoid suggesting these as learned or adjacent sources (and skip for unsolicited manual sources unless explicitly requested):

- Social / video / Q&A: `x.com`, `twitter.com`, `youtube.com`, `youtu.be`, `reddit.com`, `old.reddit.com`, `linkedin.com`, `facebook.com`, `instagram.com`, `tiktok.com`, `pinterest.com`, `quora.com`, `stackoverflow.com`
- Generic platforms / code / docs / reference / shopping: `medium.com`, bare `substack.com` (individual `*.substack.com` publications are fine), `github.com`, `gist.github.com`, `wikipedia.org`, `amazon.com`, `docs.google.com`, `drive.google.com`, `notion.so`, `npmjs.com`, `pypi.org`, `crates.io`, `arxiv.org`
- Aggregators (for learned/adjacent; fine manually if user wants them): `news.ycombinator.com`, `lobste.rs`, `techmeme.com`, `slashdot.org`, `tldr.tech`, `daily.dev`, `devurls.com`, `hckrnews.com`, `engineeringblogs.xyz`, `brutalist.report`
- Archives / shorteners / news wrappers: `archive.is`, `archive.ph`, `archive.org`, `web.archive.org`, `news.google.com`, `apple.news`, `t.co`, `bit.ly`

## Example Payloads

### 1. Typical weekly sync from recent chats

Manual additions (recurring core theme + praised blog):

```json
{
  "tool": "update_preferences",
  "arguments": {
    "addTopics": ["AI agent evals"],
    "addSources": ["https://simonwillison.net/"]
  }
}
```

Dynamic tier updates (active momentum + bridge/neighbor suggestions + promoting a validated learned topic):

```json
{
  "tool": "update_interests",
  "arguments": {
    "operations": [
      {
        "action": "pin",
        "id": "li_existing_sqlite"
      },
      {
        "action": "set_learned",
        "kind": "topic",
        "value": "Local-first sync engines"
      },
      {
        "action": "set_adjacent",
        "kind": "topic",
        "value": "WebGPU & browser graphics",
        "rationale": "Bridges TypeScript & graphics chats"
      },
      {
        "action": "set_adjacent",
        "kind": "source",
        "value": "https://jvns.ca/",
        "feedUrl": "https://jvns.ca/atom.xml",
        "rationale": "Deep systems explainers aligned with recent chats"
      }
    ]
  }
}
```

### 2. Muting a noisy topic & pruning a stale adjacent suggestion

```json
{
  "tool": "update_interests",
  "arguments": {
    "operations": [
      {
        "action": "mute",
        "kind": "topic",
        "value": "Crypto tokens"
      },
      {
        "action": "remove",
        "id": "li_stale_adjacent_id"
      }
    ]
  }
}
```
