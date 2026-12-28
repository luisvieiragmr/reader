import { openai } from "@ai-sdk/openai";
import { isStepCount, tool, ToolLoopAgent } from "ai";
import { revalidatePath } from "next/cache";
import type { ConvexHttpClient } from "convex/browser";
import { z } from "zod";
import { readerErrorMessage } from "@/lib/convex-request";
import type { Preferences } from "@/lib/reader-api";
import {
  createPreferences,
  parsePreferences,
  readArticleSlice,
  readPreferences,
  searchLibrary,
  updatePreferences,
} from "@/lib/reader-server";
import {
  MAX_SOURCES,
  normalizeSourceUrl,
  normalizeTopics,
} from "../../shared/settings";

const model = openai("gpt-5.4-mini");

export function chatAgent(convex: ConvexHttpClient, preferences: Preferences) {
  const current = {
    persisted: preferences.persisted,
    topics: preferences.topics,
    urls: preferences.sources.map((source) => source.url),
    enabled: preferences.enabled,
    briefsEnabled: preferences.briefsEnabled,
    autoLearnEnabled: preferences.autoLearnEnabled,
  };

  return new ToolLoopAgent({
    model,
    instructions: `You help one reader search and synthesize everything in their Queue library (saved articles, X bookmarks, research briefs, magazine essays, and highlights), and configure what they follow.

Current preferences:
${JSON.stringify(current)}

If persisted is false:
- The screen already asked what they want to read. Treat their answer as topics.
- Ask one short question at a time.
- If you still lack a site, ask for one or two links they already read.
- When you have at least one topic and one url, call savePreferences with the full set and enabled true, unless they said not to collect new articles.
- Then say they can search their queue or change this later.

If persisted is true:
- To search the user's library or answer questions about what they have saved, read, or highlighted, call searchQueue.
  - Pass \`query\` and optionally typed \`searches\` (\`lex\` for exact keywords/names, \`vec\` for semantic concepts, \`hyde\` for a hypothetical passage) to get strong hybrid recall across titles, bodies, and highlights.
  - Use \`collections\` when the user specifically asks about highlights, X bookmarks, briefs, or magazine essays.
  - If a snippet looks promising and you need deeper specifics to answer accurately, call readArticle with the hit's articleId (or magazinePieceId) and a bounded line window.
  - Cite articles naturally with markdown links using each match's \`href\` (e.g. [Article Title](/read/...)).
- To change topics, sources, collecting, or briefs, call savePreferences with the full replacement. Keep fields they did not mention.
- Never invent articles, quotes, or claims. If searchQueue returns no matches, say so clearly.

Topics are short phrases, at most 30, each at most 48 characters. Sources are http(s) links, at most ${MAX_SOURCES}.`,
    stopWhen: isStepCount(6),
    tools: {
      searchQueue: tool({
        description:
          "Hybrid full-text (BM25) + vector semantic search across saved articles, X bookmarks, research briefs, commissioned magazine essays, and highlights.",
        inputSchema: z.object({
          query: z
            .string()
            .describe("Primary search query (matched lexically and semantically)."),
          searches: z
            .array(
              z.object({
                type: z.enum(["lex", "vec", "hyde"]),
                query: z.string(),
              }),
            )
            .max(6)
            .optional()
            .describe(
              "Optional typed sub-queries: `lex` (exact names/terms), `vec` (semantic meaning), `hyde` (hypothetical passage).",
            ),
          collections: z
            .array(
              z.enum(["saved", "bookmark", "brief", "magazine", "highlight"]),
            )
            .optional()
            .describe("Optional collection filter (defaults to all collections)."),
          limit: z.number().int().min(1).max(12).optional(),
        }),
        execute: async ({ query, searches, collections, limit }) => {
          const cleanQuery = query.trim();
          const cleanSearches = (searches ?? [])
            .map((entry) => ({
              type: entry.type,
              query: entry.query.trim(),
            }))
            .filter((entry) => entry.query.length > 0);
          if (!cleanQuery && cleanSearches.length === 0) {
            return { error: "Need a search phrase." };
          }
          try {
            const response = await searchLibrary(convex, {
              ...(cleanQuery ? { query: cleanQuery } : {}),
              ...(cleanSearches.length > 0 ? { searches: cleanSearches } : {}),
              ...(collections && collections.length > 0 ? { collections } : {}),
              mode: "hybrid",
              limit: limit ?? 8,
            });
            return {
              matches: response.results.map((hit) => ({
                id: hit.articleId ?? hit.magazinePieceId ?? hit.chunkId,
                href: hit.href,
                title: hit.title,
                collection: hit.collection,
                ...(hit.articleId ? { articleId: hit.articleId } : {}),
                ...(hit.magazinePieceId
                  ? { magazinePieceId: hit.magazinePieceId }
                  : {}),
                ...(hit.author ? { author: hit.author } : {}),
                ...(hit.sourceLabel ? { source: hit.sourceLabel } : {}),
                ...(hit.heading ? { heading: hit.heading } : {}),
                snippet: hit.snippet,
                context: hit.context,
                score: hit.score,
              })),
            };
          } catch (error) {
            return {
              error: readerErrorMessage(error, "Could not search the queue."),
            };
          }
        },
      }),
      readArticle: tool({
        description:
          "Read a bounded line window of an article or commissioned magazine essay returned by searchQueue, including any user highlights.",
        inputSchema: z.object({
          articleId: z.string().optional(),
          magazinePieceId: z.string().optional(),
          fromLine: z.number().int().min(1).optional(),
          maxLines: z.number().int().min(1).max(240).optional(),
        }),
        execute: async ({ articleId, magazinePieceId, fromLine, maxLines }) => {
          if (!articleId && !magazinePieceId) {
            return { error: "Provide an articleId or magazinePieceId." };
          }
          try {
            const slice = await readArticleSlice(convex, {
              ...(articleId ? { articleId } : {}),
              ...(magazinePieceId ? { magazinePieceId } : {}),
              fromLine: fromLine ?? 1,
              maxLines: maxLines ?? 140,
              includeHighlights: true,
            });
            if (!slice) {
              return { error: "Article not found." };
            }
            return {
              id: slice.id,
              title: slice.title,
              collection: slice.collection,
              ...(slice.author ? { author: slice.author } : {}),
              ...(slice.source ? { source: slice.source } : {}),
              startLine: slice.startLine,
              endLine: slice.endLine,
              totalLines: slice.totalLines,
              truncated: slice.truncated,
              content: slice.content,
              highlights: slice.highlights.map((h) => h.quote),
            };
          } catch (error) {
            return {
              error: readerErrorMessage(error, "Could not read that article."),
            };
          }
        },
      }),
      savePreferences: tool({
        description:
          "Replace topics, source urls, the collect switch, and optionally the briefs switch.",
        inputSchema: z.object({
          topics: z.array(z.string()),
          urls: z.array(z.string()),
          enabled: z.boolean(),
          briefsEnabled: z.boolean().optional(),
          autoLearnEnabled: z.boolean().optional(),
        }),
        execute: async (input) => {
          const prepared = preparePreferences(input);
          if ("error" in prepared) {
            return prepared;
          }
          try {
            const parsed = parsePreferences(prepared);
            const latest = await readPreferences(convex);
            const saved = latest.persisted
              ? await updatePreferences(convex, parsed)
              : await createPreferences(convex, parsed);
            revalidatePath("/");
            revalidatePath("/settings");
            revalidatePath("/chat");
            return {
              persisted: true,
              topics: saved.topics,
              urls: saved.sources.map((source) => source.url),
              enabled: saved.enabled,
              briefsEnabled: saved.briefsEnabled,
              autoLearnEnabled: saved.autoLearnEnabled,
            };
          } catch (error) {
            return {
              error: readerErrorMessage(error, "Could not save preferences."),
            };
          }
        },
      }),
    },
  });
}

function preparePreferences(input: {
  topics: string[];
  urls: string[];
  enabled: boolean;
  briefsEnabled?: boolean;
  autoLearnEnabled?: boolean;
}):
  | {
      topics: string[];
      urls: string[];
      enabled: boolean;
      briefsEnabled?: boolean;
      autoLearnEnabled?: boolean;
    }
  | { error: string } {
  const topics = normalizeTopics(input.topics);
  if (!topics.ok) {
    return { error: topics.error };
  }
  if (topics.topics.length === 0) {
    return { error: "Add at least one topic." };
  }
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const raw of input.urls) {
    const parsed = normalizeSourceUrl(raw);
    if (!parsed.ok) {
      return { error: parsed.error };
    }
    if (seen.has(parsed.source.url)) {
      continue;
    }
    seen.add(parsed.source.url);
    urls.push(parsed.source.url);
  }
  if (urls.length === 0) {
    return { error: "Add at least one link." };
  }
  if (urls.length > MAX_SOURCES) {
    return { error: `Add at most ${MAX_SOURCES} links.` };
  }
  return {
    topics: topics.topics,
    urls,
    enabled: input.enabled,
    ...(input.briefsEnabled !== undefined
      ? { briefsEnabled: input.briefsEnabled }
      : {}),
    ...(input.autoLearnEnabled !== undefined
      ? { autoLearnEnabled: input.autoLearnEnabled }
      : {}),
  };
}
