import { openai } from "@ai-sdk/openai";
import { isStepCount, tool, ToolLoopAgent } from "ai";
import { revalidatePath } from "next/cache";
import type { ConvexHttpClient } from "convex/browser";
import { z } from "zod";
import { readerErrorMessage } from "@/lib/convex-request";
import type { ArticleSummary, Preferences } from "@/lib/reader-api";
import {
  createPreferences,
  parsePreferences,
  readArticles,
  readPreferences,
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
    instructions: `You help one reader set what they want to read, and search articles they already saved.

Current preferences:
${JSON.stringify(current)}

If persisted is false:
- The screen already asked what they want to read. Treat their answer as topics.
- Ask one short question at a time.
- If you still lack a site, ask for one or two links they already read.
- When you have at least one topic and one url, call savePreferences with the full set and enabled true, unless they said not to collect new articles.
- Then say they can search their queue or change this later.

If persisted is true:
- To find saved articles, call searchQueue. It matches title, author, or source.
- To change topics, sources, collecting, or briefs, call savePreferences with the full replacement. Keep fields they did not mention.
- Do not invent articles. If searchQueue returns no matches, say so.

Topics are short phrases, at most 30, each at most 48 characters. Sources are http(s) links, at most ${MAX_SOURCES}.`,
    stopWhen: isStepCount(4),
    tools: {
      searchQueue: tool({
        description: "Search saved articles by title, author, or source.",
        inputSchema: z.object({ query: z.string() }),
        execute: async ({ query }) => {
          const needle = query.trim().toLowerCase();
          if (!needle) {
            return { error: "Need a search phrase." };
          }
          const articles = await readArticles(convex);
          return {
            matches: articles
              .filter((article) => matchesQuery(article, needle))
              .slice(0, 8)
              .map((article) => ({
                id: article._id,
                title: article.title,
                author: article.author,
                source: article.source,
              })),
          };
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

function matchesQuery(article: ArticleSummary, needle: string): boolean {
  return `${article.title} ${article.author ?? ""} ${article.source ?? ""}`
    .toLowerCase()
    .includes(needle);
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
