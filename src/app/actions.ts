"use server";

import { revalidatePath } from "next/cache";
import { readerErrorMessage } from "@/lib/convex-request";
import type { Preferences } from "@/lib/reader-api";
import {
  collectSearch,
  createPreferences,
  openViewer,
  parsePreferences,
  readPreferences,
  saveSubmittedArticle,
  updatePreferences,
} from "@/lib/reader-server";

export async function savePreferencesAction(input: {
  topics: string[];
  enabled: boolean;
  urls: string[];
}): Promise<{ preferences: Preferences } | { error: string }> {
  const viewer = await openViewer();
  if (viewer.status !== "ready") {
    return { error: "Not authenticated" };
  }
  try {
    const parsed = parsePreferences(input);
    const current = await readPreferences(viewer.convex);
    const preferences = current.persisted
      ? await updatePreferences(viewer.convex, parsed)
      : await createPreferences(viewer.convex, parsed);
    revalidatePath("/settings");
    return { preferences };
  } catch (error) {
    return { error: readerErrorMessage(error, "Could not save settings.") };
  }
}

export async function saveArticleUrl(
  url: string,
): Promise<{ id: string } | { error: string }> {
  const viewer = await openViewer();
  if (viewer.status !== "ready") {
    return { error: "Not authenticated" };
  }
  try {
    const saved = await saveSubmittedArticle(viewer.convex, { url });
    revalidatePath("/");
    revalidatePath("/saved");
    return { id: saved.id };
  } catch (error) {
    return { error: readerErrorMessage(error, "Could not save that article.") };
  }
}

export async function collectArticlesNow(): Promise<
  { added: number } | { error: string }
> {
  const viewer = await openViewer();
  if (viewer.status !== "ready") {
    return { error: "Not authenticated" };
  }
  try {
    const result = await collectSearch(viewer.convex, { force: true });
    revalidatePath("/");
    return { added: result.added };
  } catch (error) {
    return { error: readerErrorMessage(error, "Could not collect articles.") };
  }
}
