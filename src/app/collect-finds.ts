"use server";

import { auth } from "@clerk/nextjs/server";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../../convex/_generated/api";
import { materializeFinds } from "@/lib/materialize-finds";
import { searchFinds } from "../../shared/search-finds";

export async function collectFindsAction(): Promise<
  { added: number } | { error: string }
> {
  try {
    const apiKey = process.env.EXA_API_KEY;
    if (!apiKey) {
      return { error: "EXA_API_KEY is missing." };
    }
    const convex = await getAuthedConvex();
    const settings = await convex.query(api.settings.get, {});
    if (settings.topics.length === 0 || settings.sources.length === 0) {
      return { error: "Add topics and links, then save them." };
    }

    const articles = await searchFinds({
      apiKey,
      topics: settings.topics,
      sources: settings.sources,
    });
    const pending = await convex.query(api.finds.pending, {});
    const added = await materializeFinds(
      [...articles.map((article) => article.url), ...pending],
      (article) => convex.mutation(api.finds.storeExtracted, article),
    );
    return { added };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Could not collect articles.";
    return { error: message };
  }
}

export async function prepareFindsAction(): Promise<
  { added: number } | { error: string }
> {
  try {
    const convex = await getAuthedConvex();
    const pending = await convex.query(api.finds.pending, {});
    const added = await materializeFinds(pending, (article) =>
      convex.mutation(api.finds.storeExtracted, article),
    );
    return { added };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Could not open those articles.";
    return { error: message };
  }
}

async function getAuthedConvex() {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url) {
    throw new Error("NEXT_PUBLIC_CONVEX_URL is missing.");
  }
  const session = await auth();
  if (!session.userId) {
    throw new Error("Sign in to collect articles.");
  }
  const token =
    (await session.getToken({ template: "convex" })) ??
    (await session.getToken());
  if (!token) {
    throw new Error("Missing Convex auth token.");
  }
  const client = new ConvexHttpClient(url);
  client.setAuth(token);
  return client;
}
