---
target: full app reading experience
total_score: 14
max_score: 40
na_heuristics: 
p0_count: 2
p1_count: 2
target_identity: "file:/Users/luisvieira/reader/src/components"
timestamp: 2026-11-27T13-06-14Z
slug: src-components
---
Method: dual-agent (A: 01f1e2f9-4058-4570-a109-e5553f4ffd1c · B: 1776b34e-3ef1-41b2-aa00-9c15b5662478)

### Design Health Score

| # | Heuristic | Score | Key Issue |
|---|-----------|-------|-----------|
| 1 | Visibility of System Status | 2 | No visible reading progress bar on `/read/[id]` (despite scroll-progress telemetry), silent background article fetching on Home, no unsaved-changes indicator in Settings, and `/chat` empty state renders a blank void. |
| 2 | Match System / Real World | 1 | Hamburger icon (`AlignJustify`) means "Saved"; magnifying glass "Search" opens an AI `/chat` composer; vocabulary fractures across "Articles", "Finds", "Digest", "Links", "Saved", and "Queue"; `963 words Original` collapses into one unseparated string. |
| 3 | User Control and Freedom | 1 | No back button on `/read/[id]`; no Save/Archive/Delete action on Home, Saved, or Reader; no undo when removing topics/links in Settings; `AddUrlForm` lacks `Escape` dismissal; unsaved Settings edits silently vanish on navigation. |
| 4 | Consistency and Standards | 1 | Three competing UI systems (Astryx, shadcn/ui, bespoke raw `.queue-*`/`.article-*` dark CSS), three active typefaces plus unloaded `Source Serif 4`, split top/bottom navigation with mismatched routes, and completely different row components on Home vs Saved. |
| 5 | Error Prevention | 2 | Input normalization and disabled empty submits exist, but no unsaved-changes guard in Settings, no confirmation/undo on link removal, and `px-5 sm:px-0` lets article prose hit viewport edges at `640–688px`. |
| 6 | Recognition Rather Than Recall | 1 | Icon-only bottom tabbar with zero labels; Settings buried exclusively in the top-left `Title ⌄` dropdown; `/chat` offers zero empty-state hints; Settings says "from those sites" before the user sees the Links section below. |
| 7 | Flexibility and Efficiency | 1 | Zero keyboard shortcuts (`j`/`k`, `/`, `Esc` back, save/archive), no reader typography/theme controls (`Aa`), no bulk triage, no instant keyword search. |
| 8 | Aesthetic and Minimalist Design | 2 | Calm `#0c0c0c` dark canvas and strong `43rem` desktop reading measure, undone by the floating bottom tabbar slicing across live article text, pure `#ffffff` glare with broken bold serif weight, cropped OG-text highlight cards, duplicate carousel/list items, heavy gray disabled Settings `Add` slabs, and `R&amp;D` / `(opens in a new window)` scraping artifacts. |
| 9 | Error Recovery | 2 | Inline `role="alert"` errors exist on forms and load failures, but `/read/[id]` not-found/error views offer no recovery actions ("Retry", "Back to Home") and URL-add errors give no formatting guidance. |
| 10 | Help and Documentation | 1 | Virtually absent beyond terse placeholders; `/chat`'s `emptyState` fails to render, leaving zero explanation of supported commands or search capabilities. |
| **Total** | | **14/40** | **Poor (35%) — Major UX overhaul required; core reading and navigation experience is broken** |

### Design Specificity Verdict

**LLM assessment:** The app currently reads as **three competing design systems stitched together** rather than a single, authored Matter-class reading instrument. `HomeView` and `ChatView` use Astryx (`@astryxdesign/core`); `SettingsView`, `AddUrlForm`, and `ReadLoading` use shadcn/ui with bespoke pill overrides; and `AppChrome`, `QueueView`, `SavedArticleRow`, `ReaderView`, and `LoginSurface` use raw hardcoded dark CSS (`#0c0c0c`, `#f4f4f4`, `#8d8d8d`). Typography fractures the same way: `layout.tsx` imports four font families (`Figtree`, `GeistSans`, `GeistSerifRegular`, `GeistMono`), while `globals.css` declares `--font-serif: "Source Serif 4"` and `--font-heading: "Source Serif 4"` without ever loading Source Serif 4. Worst of all, the reading surface itself — the core product promise — inherits the global app chrome (`Home ⌄` header + floating bottom tabbar) and suffers from broken bold weight, harsh `#ffffff` glare, negative serif tracking, and illegible light-mode text selection.

**Deterministic scan:**
- **Static CLI (`impeccable detect --json src/components src/app`):** Exit code `0`, `0` findings across 36 files (static mode runs regex rules only and does not evaluate computed styles, DOM heading outlines, or third-party Clerk DOM).
- **Live browser `detect.js` across 5 signed-in routes (`496×560` mobile and `1280×800` desktop) + signed-out `/`:** Surfaced **5 distinct findings** (`0` on `/saved`, `/chat`, `/settings`; `0` horizontal overflow across all routes):
  1. **`skipped-heading`** (warning, `/` mobile & desktop — `src/components/home-view.tsx:377,114`): `<Heading level={1} className="sr-only">Home</Heading>` jumps straight to `<h3>` inside `HighlightCard` before the first `<h2>` ("Articles"). **Genuine** — missed by static review, caught by detector.
  2. **`edge-flush-cards`** (warning, `/` mobile only — `src/components/home-view.tsx:387-395`): `div.astryx-carousel-scroller` has `0px` internal padding at rest with `hasEdgeFade={false}`. **Borderline/minor genuine** — outer `.queue-frame` provides `18px` viewport inset, so cards don't hit the screen edge, but `0px` scroller padding causes hard clipping on scroll and clips `queue-focus` (`outline-offset: 3px`) focus rings.
  3. **`flat-type-hierarchy`** (advisory, `/` desktop only — `src/components/home-view.tsx`): Role sizes `h3 17px, h2 20px, h1 24px` (max adjacent step `1.20:1` vs `1.25:1`). **Partially false positive** because `h1` is `sr-only` (visible topbar title `"Home"` is a `29.6px` `<button>`), though the visible step between section `<h2>` (`20px`) and row `<h3>` (`18px`) is genuinely tight (`1.11×`), aligning with the LLM review.
  4. **`kicker-above-heading`** (warning, `/read/[id]` mobile & desktop — `src/components/reader-view.tsx:319`, `src/app/globals.css:173-180`): `p.article-kicker` (`11.52px` uppercase tracked `"OpenAI"`) directly above `h1.article-title`. **Genuine rule match** — carries real publication attribution, so moving it into a clean post-title byline/metadata row preserves meaning without the uppercase eyebrow pattern.
  5. **`low-contrast`** (advisory, signed-out `/` & `/sign-in`): Clerk `#identifier-field` placeholder (`"Enter your email address"`) measures `4.2:1` (`#9c9792` on `#373533`, below `4.5:1` AA). **Genuine** — caught by live browser detector.

**Visual overlays:** Live `detect.js` injection and DOM overlays succeeded across the inspected routes (`2` overlays on `/`, `1` on `/read/[id]`, `1` on signed-out `/`), and the temporary `impeccable live-server` was cleanly stopped afterward.

### Overall Impression

The dark editorial ambition and desktop reading measure (`43rem`, ~72 chars/line) give Queue the bones of a calm Matter-style reader, and the invisible scroll/dwell telemetry in `ReaderView` shows real care for reading behavior. Today, however, the reading experience itself is undermined at every turn: bold text vanishes, highlights are unreadable, the bottom tabbar slices across live prose, and navigating between Home, Saved, Search, and Settings feels like jumping across three separate apps. **Single biggest opportunity:** unify the design system around one crisp editorial dark/paper palette and rebuild `/read/[id]` as a distraction-free, typographically exquisite reading sanctuary.

### What's Working

1. **Disciplined Desktop Reading Measure (`src/app/globals.css`, `src/components/reader-view.tsx`):** `max-width: 43rem` (`688px`) yields ~72 characters per line at `1280px` desktop, paired with `text-wrap: balance` on titles and `text-wrap: pretty` on prose.
2. **Non-Blocking Reading Engagement Engine (`src/components/reader-view.tsx`):** `useReadingObserver` cleanly tracks active viewport dwell, page visibility, and scroll milestones (`25% / 50% / 80%`) with `IntersectionObserver` + `requestAnimationFrame` — ready to power a visible reading-progress hairline and resume-position UX.
3. **Structured Home Article Row Anatomy (`src/components/home-view.tsx`):** Publisher favicon, domain name, balanced 2-line title, short excerpt, cover image, and metadata over subtle dividers is the strongest, most authentic reader pattern in the app and should become the shared row component across Home and Saved.

### Priority Issues

1. **[P0] Broken Reading Typography, Unreadable Selection & Dark-Mode Glare (`/read/[id]`)**
   - **What:** `src/app/layout.tsx` loads only `GeistSerifRegular` (`400`, no bold/italic) alongside three other fonts while `src/app/globals.css:19-22, 94, 154-157, 198-269` references an unloaded `Source Serif 4`, sets body ink to pure `#ffffff` with `-0.02em` serif tracking, sets `strong` to `font-weight: 500` (visually indistinguishable from `400`), inverts heading scale (`h3` at `20.7px` ≈ `20px` body, `h4` at `17.7px` < body), uses light-mode `--highlight: #cfe4ff` for `::selection` (`1.3:1` contrast with white ink), places an uppercase `article-kicker` above `<h1>`, and `src/components/reader-view.tsx:318` uses `px-5 sm:px-0` which strips all horizontal padding at `640–688px`.
   - **Why it matters:** Reading long-form prose is the core purpose of the app. Invisible bold lead-ins flatten article structure, selecting a passage makes it unreadable, pure `#ffffff` + tight tracking causes eye strain, and `640–688px` screens smash prose into the viewport edges.
   - **Fix:** Commit to one UI sans (`Figtree` or `GeistSans`) + one full-weight variable editorial serif (`Source Serif 4` or `Newsreader` with weights `400–700` + true italic) + `GeistMono` for code. Soften dark-mode body ink to `#e7e5e0` (~15:1 on `#0c0c0c`), set body serif tracking to `0`, `line-height: 1.68`, `strong` weight `650`/`700`, proper heading scale (`h2` `1.5rem`, `h3` `1.25rem`, `h4` `1.0625rem` semibold), accessible dark `::selection` (`rgba(147, 197, 253, 0.28)` with `#f7f7f7` ink), persistent gutters (`px-5 sm:px-8`), and fold the publication attribution into a clean post-title byline row instead of an uppercase kicker above `<h1>`.
   - **Suggested command:** `/impeccable typeset`

2. **[P0] Reader Chrome Intrusion & Missing Reading Controls (`/read/[id]`)**
   - **What:** `src/components/reader-view.tsx:312-372` wraps the article inside global `AppChrome` (`src/components/app-chrome.tsx:50-189`), leaving the sticky header reading `Home ⌄` (with no Back button), pinning the floating opaque bottom tabbar (`queue-tabbar`) directly over active lines of prose, collapsing `formatMeta` into `963 words Original` with no separator or external-link affordance, and providing zero reader controls or end-of-article actions.
   - **Why it matters:** Having floating navigation permanently slice through the sentence you are reading breaks immersion immediately, and readers have no way to return cleanly, see how far along they are, adjust reading comfort (`Aa`), or save/archive what they just read.
   - **Fix:** Give `/read/[id]` a dedicated, minimal **Reader Shell** without the bottom tabbar: an auto-hiding top bar with a Back button, a subtle 2px scroll-progress bar wired to existing `measureArticleProgress`, condensed article title after scrolling past `<h1>`, a Save/Archive toggle, and an `Aa` popover (font size, serif/sans, Dark / Warm Paper / Light reading themes). Format metadata cleanly (`OpenAI · Nov 27 · 5 min read · Original ↗`) and add a quiet end-of-article footer (`Archive` / `Next article`).
   - **Suggested command:** `/impeccable layout`

3. **[P1] Split-Brain Navigation, Misleading Icons & Broken Search/Chat Mental Model (`AppChrome`, `/chat`, `/saved`)**
   - **What:** `src/components/app-chrome.tsx:54-187` splits routes across a top-left `Title ⌄` dropdown (`Home`, `Saved`, `Settings` — no `Search`) and an icon-only bottom pill (`Home`, `Search`, `Saved` — no `Settings`), uses a hamburger icon (`AlignJustify`) for `Saved` and a solid-filled blob for active `Home`, and lacks `Escape` dismissal on `AddUrlForm`. Meanwhile, clicking the magnifying glass `"Search"` opens `/chat` (`src/components/chat-view.tsx:62-119`), a blank AI chat composer with no `<h1>` and a broken/invisible `emptyState`.
   - **Why it matters:** Users shouldn't have to memorize two overlapping menus for four routes, guess that a hamburger icon opens their Saved list, or hit a blank chatbot void when they wanted to find an article quickly.
   - **Fix:** Consolidate into one clear navigation structure with visible icon + label tabs (`Home`, `Saved` using `Bookmark`/`Library`, `Search` or `Ask` with honest labeling, and `Settings` in the profile menu or 4th tab, removing the redundant `Title ⌄` menu). Add `Escape` + outside-click dismissal to `AddUrlForm`. On `/chat`, either put instant client/server keyword filtering above an optional AI assistant or re-label it `"Ask"` with a clear `<h1>`, working empty state, and 2–3 clickable starter prompts.
   - **Suggested command:** `/impeccable clarify`

4. **[P1] Three Competing Design Systems & Cross-Page Fragmentation (`globals.css`, `Saved`, `Settings`)**
   - **What:** `HomeView`/`ChatView` (Astryx), `SettingsView`/`AddUrlForm` (shadcn + heavy full-width gray disabled `"Add"` pills), and `QueueView`/`SavedArticleRow` (raw CSS, oversized `28px` titles, tiny `32px` mobile thumbnails, missing `onError` image fallback, barren empty state) diverge in tokens, surface elevation, button styles, and row anatomy.
   - **Why it matters:** Every route transition feels like entering a different prototype, breaking trust and polish. On `/saved`, new users hit a dead-end sentence with no CTA; on `/settings`, edits silently drop if the user navigates away without scrolling to `Save`.
   - **Fix:** Consolidate onto one token-backed component layer (Astryx with a cohesive dark editorial theme) and retire duplicate raw/shadcn styling. Reuse a single unified `ArticleRow` across Home and Saved (with `onError` fallback and quick Save/Archive actions), give `/saved` a purposeful empty state with an inline `"Save a URL"` button, replace stacked disabled `"Add"` slabs in Settings with compact inline submit controls + auto-save (or a sticky unsaved-changes bar), and add specific `aria-label`s to Settings remove buttons (`Remove lobste.rs`).
   - **Suggested command:** `/impeccable distill`

5. **[P2] Home Feed Duplication, Cropped OG Cards, Heading/Carousel Hygiene & Scraped Text Leakage**
   - **What:** `src/components/home-view.tsx` repeats the 4 `HighlightCard` articles immediately at the top of `Articles`, crops 16:9 text-heavy OG images into portrait cards right behind overlaid titles, skips `h1 → h3` (`skipped-heading`), clips mobile carousel focus rings (`edge-flush-cards`), shows no read time on finds, and renders raw HTML entities (`R&amp;D 100 Awards`) and scraped screen-reader text (`(opens in a new window)`, leading underlined spaces) in `src/lib/html-to-markdown.ts`.
   - **Why it matters:** Seeing the same 4 stories twice above the fold with garbled cropped OG text and raw HTML entities undercuts the editorial polish of a curated reader and breaks accessible heading structure.
   - **Fix:** Exclude highlighted items from the `Articles` list below (or render Highlights as clean `16:9` / `3:2` editorial cards with titles below the image instead of overlaid on text-heavy OG banners). Add an `sr-only` `<h2>Highlights</h2>` to fix `h1 → h3`, add subtle horizontal padding/scroll-padding to the carousel so focus outlines aren't clipped, decode HTML entities in titles/excerpts, strip `(opens in a new window)` / `\u2060` and trim leading link whitespace during extraction, and surface read-time estimates consistently.
   - **Suggested command:** `/impeccable harden`

### Persona Red Flags

- **Alex (Impatient Power User):** Zero keyboard shortcuts (`j`/`k`, `/`, `s` save, `a` archive, `Esc` to close `AddUrlForm` or exit `/read/[id]`); no one-click Save/Dismiss/Archive triage on Home, Saved, or Reader; magnifying glass `Search` forces a slow AI chat round-trip instead of instant title filtering; Settings chip/link removals silently disappear unless Alex scrolls down and clicks `Save`.
- **Sam (Accessibility-Dependent User):** `::selection` fails contrast at `1.3:1` (`#ffffff` on `#cfe4ff`); `Home` skips `h1 → h3` and `/chat` omits `<h1>` with an empty DOM empty state; `Settings` renders identical unlabeled `Remove` buttons (`button "Remove"`) and awkward `"AI Remove AI"` chip announcements; `<strong>` in articles is visually indistinguishable from regular prose; fixed `queue-tabbar` obscures focused links near the bottom of `/read/[id]` (no `scroll-padding-bottom`); scraped `(opens in a new window)` text creates redundant SR announcements while `Original` (`target="_blank"`) gives none.
- **Casey (Distracted Mobile User):** The floating bottom tabbar directly covers the bottom ~2 lines of live prose on `/read/[id]`; primary actions (`+`, `Home ⌄` menu, profile) sit out of one-handed thumb reach at the very top while the thumb zone holds 3 unlabeled icons; no visible reading progress, saved scroll position, or read-time estimates on Home finds to judge a 3-minute commute read; Settings stacks two massive full-width disabled `"Add"` pills that push the rest of the form below the fold.

### Minor Observations

- **Signed-out email input contrast:** Clerk's `#identifier-field` placeholder (`"Enter your email address"`) measures `4.2:1` (`#9c9792` on `#373533`, just shy of `4.5:1` AA) on `/` and `/sign-in`; bump placeholder lightness slightly in Clerk appearance overrides.
- **`ReadLoading` header jump:** `src/app/read/[id]/loading.tsx` prints static `"Queue"` in the header instead of matching the Reader shell, causing a layout/copy jump on hydration.
- **`UserButton` hydration shift:** Top-right Clerk avatar mounts after initial paint without a reserved `size-8 md:size-9` box, shifting the header right cluster.
- **Date timezone drift:** `HomeView` formats dates in `UTC` while `ReaderView` formats in local time, so the same article can display different dates across views.
- **External link transparency:** Un-materialized finds on Home link straight out to third-party URLs with no visual distinction from in-app `/read/[id]` articles; external links inside articles lack a subtle `↗` indicator.
- **Dead CSS tokens:** `globals.css` defines unused `--highlight-strong: #f3e08a` and sets `.article-body { font-size: 1.2rem }` only to override `p, li, blockquote` to `1.25rem`.

### Questions to Consider

1. **Is this a quiet *reading* sanctuary or a *discovery feed*?** Right now Home leads with 24+ discovered links (pushing `Saved` off-screen) while `/read/[id]` doesn't let you save, finish, or comfortably customize reading — if you design the entire app backward from 20 uninterrupted minutes inside an article, how much chrome should disappear?
2. **Should the magnifying glass give instant keyword search first, with AI chat as a secondary mode?** Right now tapping `Search` lands in a blank AI composer, disappointing users who just want to jump to an article they remember in 2 seconds.
3. **Are you ready to retire the competing shadcn and raw `.queue-*` styles in favor of one unified editorial theme?** Consolidating on a single design language and one paired serif+sans system will deliver more visual polish than tweaking any single page in isolation.
