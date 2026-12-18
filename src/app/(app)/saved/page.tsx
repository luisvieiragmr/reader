import { Suspense } from "react";
import { AppChromeHidden } from "@/components/app-chrome";
import { ConvexAuthMismatch } from "@/components/convex-auth-mismatch";
import { LoginSurface } from "@/components/login-surface";
import { SavedSkeleton } from "@/components/page-skeletons";
import { QueueView } from "@/components/queue-view";
import { readerErrorMessage } from "@/lib/convex-request";
import type { ArticleSummary, BriefSummary } from "@/lib/reader-api";
import {
  openViewer,
  readArticles,
  readBookmarks,
  readBriefs,
  readXConnectionStatus,
} from "@/lib/reader-server";

export const maxDuration = 60;

async function SavedContent() {
  const viewer = await openViewer();
  if (viewer.status === "signed-out") {
    return (
      <AppChromeHidden>
        <LoginSurface />
      </AppChromeHidden>
    );
  }
  if (viewer.status === "missing-convex-token") {
    return <ConvexAuthMismatch />;
  }

  let articles: ArticleSummary[] = [];
  let briefs: BriefSummary[] = [];
  let bookmarks: ArticleSummary[] = [];
  let xConnected = false;
  let loadError: string | null = null;
  try {
    const [loadedArticles, loadedBriefs, loadedBookmarks, xConnection] =
      await Promise.all([
        readArticles(viewer.convex),
        readBriefs(viewer.convex),
        readBookmarks(viewer.convex),
        readXConnectionStatus(viewer.convex).catch(() => null),
      ]);
    articles = loadedArticles;
    briefs = loadedBriefs;
    bookmarks = loadedBookmarks;
    xConnected = xConnection !== null;
  } catch (error) {
    loadError = readerErrorMessage(error, "Could not load articles.");
  }

  return (
    <QueueView
      articles={articles}
      briefs={briefs}
      bookmarks={bookmarks}
      xConnected={xConnected}
      loadError={loadError}
    />
  );
}

export default function SavedPage() {
  return (
    <Suspense fallback={<SavedSkeleton />}>
      <SavedContent />
    </Suspense>
  );
}
