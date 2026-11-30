# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

A person who saves articles to read later, follows a few trusted sites, and sometimes uses ChatGPT, Claude, or Cursor while reading and researching. They open Queue to read, not to manage a social feed.

## Product Purpose

Queue is a personal read-later app. You save a public article, follow sources and topics, and read in a quiet editorial view. Success is returning to something you saved and being able to find it again, including from an agent you already use.

## Positioning

The queue is per person, and the same account is what an agent writes to. Reading activity (opens, time on the page, and how far the piece was scrolled) can become a research brief on Home. Agents connect with Clerk OAuth to this user’s MCP server, not with a pasted API key.

## Operating Context

The signed-in app is a phone and desktop website: Home, a serif reader, Saved, Search, and Settings. Home collects matching articles from the user’s sources when they open the app, at most every four hours. A scheduled job may write a research brief from recent reading. Agents call `/api/mcp`.

## Capabilities and Constraints

- Save a public URL. The app extracts title, author, date, and readable text.
- Save plain text from an agent (`save_text_article`) when there is no public URL.
- List recent articles (`list_articles`) and save a URL (`save_article`) over MCP, with a Clerk OAuth token and the `profile` scope.
- Follow up to the app’s source and topic limits. Automatic discovery can be turned off.
- Search saved articles and update topics, sources, and discovery in chat.
- Research briefs run only when there is enough recent reading to support a subject, and only if the deployment has the model and search keys. A brief is not guaranteed on every visit.
- Accounts are isolated. There is no shared library, no audio, and no native iOS or Mac app.
- No public pricing, testimonials, or customer logos are available. Do not invent them.

## Brand Commitments

The product name is Queue. The signed-out landing page stays in the existing dark reader palette and should feel as quiet as the reading view. The landing content follows the approved section order: navigation, hero, tabbed product showcase, feature field, agents, a short sequence, and a close. Product showcase images are screenshots of Queue, not illustrated substitutes.

## Evidence on Hand

Working surfaces live in `src/components/` (`home-view`, `reader-view`, `queue-view`, `chat-view`, `settings-view`). MCP tools are `save_article`, `save_text_article`, and `list_articles` in `mcp/create-handler.ts`. There are no customer quotes, press logos, or pricing pages.

## Product Principles

- Show the reading surface instead of describing a platform.
- Claim only behavior the app actually has.
- Keep each person’s queue private to that account.
- Prefer a short page over a catalog of features.
- Let agents in through the same account the reader already uses.
