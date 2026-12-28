import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { auth } from "@clerk/nextjs/server";
import { verifyClerkToken } from "@clerk/mcp-tools/next";
import { z } from "zod";
import {
  getArticleForMcp,
  getLibraryStatusForMcp,
  getPreferencesForMcp,
  listArticlesForMcp,
  saveArticleForMcp,
  saveTextArticleForMcp,
  searchLibraryForMcp,
  updateInterestsForMcp,
  updatePreferencesForMcp,
} from "./save";
import { getMcpConfig, verifyMcpJwt } from "./oauth";
import { authFailureReason } from "./auth-diagnostics";

/** Build the MCP request handler (tools only — auth is applied in handleMcpRequest). */
export function createReaderMcpHandler() {
  return createMcpHandler(
    (server) => {
      server.registerTool(
        "save_article",
        {
          title: "Save Article",
          _meta: { securitySchemes: [{ type: "oauth2", scopes: ["profile"] }] },
          description:
            "Fetch a public article URL, extract readable content, and save it to the Reader queue for the authenticated user.",
          inputSchema: z.object({
            url: z
              .string()
              .describe("Public http(s) URL of the article to save"),
          }),
        },
        async ({ url }, { http }) => {
          try {
            const result = await saveArticleForMcp(url, http!.authInfo!.token);
            return {
              content: [
                {
                  type: "text" as const,
                  text: `Saved “${result.title}” (${result.id})\n${result.url}`,
                },
              ],
            };
          } catch (error) {
            const message =
              error instanceof Error ? error.message : "Could not save article.";
            return {
              content: [{ type: "text" as const, text: message }],
              isError: true,
            };
          }
        },
      );

      server.registerTool(
        "save_text_article",
        {
          title: "Save Article from Text",
          description: "Save an article directly to the signed-in user's Reader queue. When asked to turn a conversation into an article, compose the article from the conversation and pass its title and finished plain-text body. No public URL is needed.",
          _meta: { securitySchemes: [{ type: "oauth2", scopes: ["profile"] }] },
          inputSchema: z.object({
            title: z.string().trim().min(1).max(500),
            content: z.string().trim().min(1).max(100_000).describe("Plain text, with blank lines between paragraphs."),
            source: z.string().trim().min(1).max(500).optional().describe("Source label. Defaults to ChatGPT."),
          }),
        },
        async (article, { http }) => {
          try {
            const { url } = await saveTextArticleForMcp(article, http!.authInfo!.token);
            return { content: [{ type: "text", text: `Saved “${article.title}”\n${url}` }] };
          } catch (error) {
            return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "Could not save article." }] };
          }
        },
      );

      server.registerTool(
        "list_articles",
        {
          title: "List Articles",
          _meta: { securitySchemes: [{ type: "oauth2", scopes: ["profile"] }] },
          description:
            "List recent articles in the authenticated user’s Reader queue.",
          inputSchema: z.object({}),
        },
        async (_args, { http }) => {
          try {
            const articles = await listArticlesForMcp(http!.authInfo!.token);
            return {
              content: [
                {
                  type: "text" as const,
                  text:
                    articles.length === 0
                      ? "No articles yet."
                      : JSON.stringify(articles, null, 2),
                },
              ],
            };
          } catch (error) {
            const message =
              error instanceof Error ? error.message : "Could not list articles.";
            return {
              content: [{ type: "text" as const, text: message }],
              isError: true,
            };
          }
        },
      );

      server.registerTool(
        "search_library",
        {
          title: "Search Library",
          _meta: { securitySchemes: [{ type: "oauth2", scopes: ["profile"] }] },
          description:
            "Hybrid full-text (BM25) + vector semantic search across the user's saved articles, X bookmarks, research briefs, commissioned magazine essays, and highlights. Pass `query` for automatic hybrid search and/or typed `searches` (`lex` for exact keywords, `vec` for semantic phrasing, `hyde` for a hypothetical answer passage). Returns compact snippets, provenance context, and IDs to fetch with `get_article`.",
          inputSchema: z.object({
            query: z
              .string()
              .trim()
              .min(1)
              .max(500)
              .optional()
              .describe("Primary search query (runs across both lexical and vector indexes with 2x weight)."),
            searches: z
              .array(
                z.object({
                  type: z.enum(["lex", "vec", "hyde"]),
                  query: z.string().trim().min(1).max(500),
                }),
              )
              .max(8)
              .optional()
              .describe("Optional typed sub-queries: `lex` (exact keywords), `vec` (semantic meaning), `hyde` (hypothetical passage)."),
            collections: z
              .array(
                z.enum(["saved", "bookmark", "brief", "magazine", "highlight"]),
              )
              .optional()
              .describe("Restrict search to specific collections (default: all)."),
            limit: z.number().int().min(1).max(20).optional(),
            minScore: z.number().min(0).max(1).optional(),
            collapseBySource: z
              .boolean()
              .optional()
              .describe("Keep only the best matching passage per document (default: true)."),
          }),
        },
        async (args, { http }) => {
          try {
            if (!args.query && (!args.searches || args.searches.length === 0)) {
              return {
                isError: true,
                content: [
                  {
                    type: "text" as const,
                    text: "Provide a `query` string or at least one entry in `searches`.",
                  },
                ],
              };
            }
            const response = await searchLibraryForMcp(args, http!.authInfo!.token);
            return {
              content: [
                {
                  type: "text" as const,
                  text:
                    response.results.length === 0
                      ? "No matching passages found in the library."
                      : JSON.stringify(response, null, 2),
                },
              ],
            };
          } catch (error) {
            const message =
              error instanceof Error
                ? error.message
                : "Could not search library.";
            return {
              content: [{ type: "text" as const, text: message }],
              isError: true,
            };
          }
        },
      );

      server.registerTool(
        "get_article",
        {
          title: "Get Article Content",
          _meta: { securitySchemes: [{ type: "oauth2", scopes: ["profile"] }] },
          description:
            "Read a saved article, X bookmark, research brief, or commissioned magazine essay by ID (from `search_library` or `list_articles`), with optional line-range slicing (`fromLine`, `maxLines`) and user highlights.",
          inputSchema: z.object({
            id: z
              .string()
              .trim()
              .min(1)
              .describe("Article ID (`articleId`) or commissioned magazine piece ID (`magazinePieceId`)."),
            kind: z
              .enum(["article", "magazinePiece"])
              .optional()
              .describe("Defaults to `article`. Pass `magazinePiece` when fetching a `magazinePieceId`."),
            fromLine: z.number().int().min(1).optional(),
            maxLines: z.number().int().min(1).max(400).optional(),
            includeHighlights: z.boolean().optional(),
          }),
        },
        async (args, { http }) => {
          try {
            const doc = await getArticleForMcp(args, http!.authInfo!.token);
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(doc, null, 2),
                },
              ],
            };
          } catch (error) {
            const message =
              error instanceof Error
                ? error.message
                : "Could not read article.";
            return {
              content: [{ type: "text" as const, text: message }],
              isError: true,
            };
          }
        },
      );

      server.registerTool(
        "library_status",
        {
          title: "Library Status",
          _meta: { securitySchemes: [{ type: "oauth2", scopes: ["profile"] }] },
          description:
            "Inspect the authenticated user's Queue library index: document counts by collection (`saved`, `bookmark`, `brief`, `magazine`, `highlight`), pending indexing jobs, active topics, learned topics, and followed sources.",
          inputSchema: z.object({}),
        },
        async (_args, { http }) => {
          try {
            const status = await getLibraryStatusForMcp(http!.authInfo!.token);
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(status, null, 2),
                },
              ],
            };
          } catch (error) {
            const message =
              error instanceof Error
                ? error.message
                : "Could not inspect library status.";
            return {
              content: [{ type: "text" as const, text: message }],
              isError: true,
            };
          }
        },
      );

      server.registerTool(
        "get_preferences",
        {
          title: "Get Reading Preferences",
          _meta: { securitySchemes: [{ type: "oauth2", scopes: ["profile"] }] },
          annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
          description:
            "Read the authenticated user's complete Reader preferences: manual tracked topics and followed sources, discovery/briefs/auto-learn toggles, automatically learned topics and sources (`learned`), adjacent topic and source suggestions (`adjacent`, with rationales), muted items (`muted`), and configured limits.",
          inputSchema: z.object({}),
        },
        async (_args, { http }) => {
          try {
            const profile = await getPreferencesForMcp(http!.authInfo!.token);
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(profile, null, 2),
                },
              ],
            };
          } catch (error) {
            const message =
              error instanceof Error
                ? error.message
                : "Could not load preferences.";
            return {
              content: [{ type: "text" as const, text: message }],
              isError: true,
            };
          }
        },
      );

      server.registerTool(
        "update_preferences",
        {
          title: "Update Reading Preferences",
          _meta: { securitySchemes: [{ type: "oauth2", scopes: ["profile"] }] },
          annotations: {
            readOnlyHint: false,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
          description:
            "Update the authenticated user's manual Reader preferences in a single atomic call: add, remove, or replace tracked topics (max 30, <= 48 chars each) and followed source URLs/domains (max 20), and toggle automatic discovery (`enabled`), research briefs (`briefsEnabled`), or automatic reading learning (`autoLearnEnabled`). Prefer `addTopics`/`removeTopics` and `addSources`/`removeSources` over full replacement so existing preferences are preserved. Returns the refreshed full preferences profile including learned, adjacent, and muted interests.",
          inputSchema: z.object({
            addTopics: z
              .array(z.string().trim().min(1).max(48))
              .max(30)
              .optional()
              .describe("Manual topics to add."),
            removeTopics: z
              .array(z.string().trim().min(1).max(48))
              .max(30)
              .optional()
              .describe("Manual topics to remove (case-insensitive)."),
            replaceTopics: z
              .array(z.string().trim().min(1).max(48))
              .max(30)
              .optional()
              .describe(
                "Replace the entire manual topics list. Cannot be combined with addTopics or removeTopics.",
              ),
            addSources: z
              .array(z.string().trim().min(1).max(500))
              .max(20)
              .optional()
              .describe("Publication or feed URLs (or domains) to add."),
            removeSources: z
              .array(z.string().trim().min(1).max(500))
              .max(20)
              .optional()
              .describe("Source URLs or domains to remove."),
            replaceSources: z
              .array(z.string().trim().min(1).max(500))
              .max(20)
              .optional()
              .describe(
                "Replace the entire manual sources list. Cannot be combined with addSources or removeSources.",
              ),
            enabled: z
              .boolean()
              .optional()
              .describe("Turn automatic article discovery on or off."),
            briefsEnabled: z
              .boolean()
              .optional()
              .describe("Turn automatic research briefs on or off."),
            autoLearnEnabled: z
              .boolean()
              .optional()
              .describe(
                "Turn automatic reading learning and adjacent discovery on or off.",
              ),
          }),
        },
        async (args, { http }) => {
          try {
            if (Object.values(args).every((value) => value === undefined)) {
              return {
                isError: true,
                content: [
                  {
                    type: "text" as const,
                    text: "Provide at least one preference field to update.",
                  },
                ],
              };
            }
            if (
              args.replaceTopics !== undefined &&
              (args.addTopics !== undefined || args.removeTopics !== undefined)
            ) {
              return {
                isError: true,
                content: [
                  {
                    type: "text" as const,
                    text: "Pass either replaceTopics or addTopics/removeTopics, not both.",
                  },
                ],
              };
            }
            if (
              args.replaceSources !== undefined &&
              (args.addSources !== undefined || args.removeSources !== undefined)
            ) {
              return {
                isError: true,
                content: [
                  {
                    type: "text" as const,
                    text: "Pass either replaceSources or addSources/removeSources, not both.",
                  },
                ],
              };
            }
            const profile = await updatePreferencesForMcp(
              args,
              http!.authInfo!.token,
            );
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(profile, null, 2),
                },
              ],
            };
          } catch (error) {
            const message =
              error instanceof Error
                ? error.message
                : "Could not update preferences.";
            return {
              content: [{ type: "text" as const, text: message }],
              isError: true,
            };
          }
        },
      );

      server.registerTool(
        "update_interests",
        {
          title: "Update Learned, Adjacent & Muted Interests",
          _meta: { securitySchemes: [{ type: "oauth2", scopes: ["profile"] }] },
          annotations: {
            readOnlyHint: false,
            destructiveHint: false,
            idempotentHint: true,
            openWorldHint: false,
          },
          description:
            "Full write access over learned topics/sources, adjacent topic/source suggestions, and muted items in one atomic batch call. Actions: `set_learned` (add or boost an active learned topic or source), `set_adjacent` (add or update an adjacent topic or source suggestion, with optional `rationale`), `pin` (promote an existing learned or adjacent item into permanent manual topics/sources), `mute` (exclude an existing or brand-new topic or source from discovery, briefs, and auto-learning, also removing it from manual preferences if present), `unmute` (restore a muted item), and `remove` (delete a learned, adjacent, or muted entry without muting it). Identify items by `id` (from `get_preferences`) or by `kind` (`topic` | `source`) + `value` (topic phrase or source URL/domain).",
          inputSchema: z.object({
            operations: z
              .array(
                z.object({
                  action: z
                    .enum([
                      "set_learned",
                      "set_adjacent",
                      "pin",
                      "mute",
                      "unmute",
                      "remove",
                    ])
                    .describe("Mutation to perform on the interest."),
                  id: z
                    .string()
                    .trim()
                    .min(1)
                    .optional()
                    .describe("Existing interest ID from `get_preferences`."),
                  kind: z
                    .enum(["topic", "source"])
                    .optional()
                    .describe(
                      "Required when creating or targeting by `value` instead of `id`.",
                    ),
                  value: z
                    .string()
                    .trim()
                    .min(1)
                    .max(500)
                    .optional()
                    .describe("Topic phrase (<= 48 chars) or source URL/domain."),
                  feedUrl: z
                    .string()
                    .trim()
                    .min(1)
                    .max(500)
                    .optional()
                    .describe("Optional RSS/Atom/JSON feed URL when `kind` is `source`."),
                  rationale: z
                    .string()
                    .trim()
                    .max(120)
                    .optional()
                    .describe(
                      "Optional short explanation (<= 120 chars), especially useful for `set_adjacent`.",
                    ),
                }),
              )
              .min(1)
              .max(25)
              .describe("Ordered list of interest operations to apply atomically."),
          }),
        },
        async ({ operations }, { http }) => {
          try {
            for (const op of operations) {
              if (!op.id && (!op.kind || !op.value)) {
                return {
                  isError: true,
                  content: [
                    {
                      type: "text" as const,
                      text: "Each operation must provide either `id` or both `kind` and `value`.",
                    },
                  ],
                };
              }
            }
            const result = await updateInterestsForMcp(
              operations,
              http!.authInfo!.token,
            );
            return {
              content: [
                {
                  type: "text" as const,
                  text: JSON.stringify(result, null, 2),
                },
              ],
            };
          } catch (error) {
            const message =
              error instanceof Error
                ? error.message
                : "Could not update interests.";
            return {
              content: [{ type: "text" as const, text: message }],
              isError: true,
            };
          }
        },
      );
    },
    {
      serverInfo: {
        name: "reader",
        version: "1.0.0",
      },
    },
  );
}

const mcpHandler = createReaderMcpHandler();

/** Require a Clerk OAuth token minted for this MCP resource. */
export async function handleMcpRequest(request: Request): Promise<Response> {
  const { resource } = getMcpConfig();
  return withMcpAuth(mcpHandler, async (_, token) => {
    if (!token) {
      console.info("[reader-mcp] auth: missing_bearer_token");
      return undefined;
    }
    try {
      await verifyMcpJwt(token);
    } catch (error) {
      console.warn("[reader-mcp] auth:", authFailureReason(error));
      return undefined;
    }
    try {
      const verified = verifyClerkToken(await auth({ acceptsToken: "oauth_token" }), token);
      if (!verified) console.warn("[reader-mcp] auth: clerk_rejected_token");
      return verified;
    } catch {
      console.warn("[reader-mcp] auth: clerk_verification_failed");
      return undefined;
    }
  }, {
    required: true,
    requiredScopes: ["profile"],
    resourceUrl: new URL(resource).origin,
    resourceMetadataPath: "/.well-known/oauth-protected-resource/api/mcp",
  })(request);
}
