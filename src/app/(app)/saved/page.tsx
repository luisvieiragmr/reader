import { Suspense } from "react";
import { AppChromeHidden } from "@/components/app-chrome";
import { ConvexAuthMismatch } from "@/components/convex-auth-mismatch";
import { LoginSurface } from "@/components/login-surface";
import { SavedSkeleton } from "@/components/page-skeletons";
import { QueueView, type SavedTab } from "@/components/queue-view";
import { readerErrorMessage } from "@/lib/convex-request";
import type {
  ArticleSummary,
  BriefSummary,
  SavedHighlight,
} from "@/lib/reader-api";
import {
  openViewer,
  readArticles,
  readBookmarks,
  readBriefs,
  readHighlights,
  readXConnectionStatus,
} from "@/lib/reader-server";

export const maxDuration = 60;

function parseSavedTab(raw: string | string[] | undefined): SavedTab {
  if (
    raw === "saved" ||
    raw === "highlights" ||
    raw === "briefs" ||
    raw === "bookmarks"
  ) {
    return raw;
  }
  return "saved";
}

async function SavedContent({
  searchParams,
}: Pick<PageProps<"/saved">, "searchParams">) {
  const resolvedSearch = await searchParams;
  const initialTab = parseSavedTab(resolvedSearch.tab);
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
  let highlights: SavedHighlight[] = [];
  let briefs: BriefSummary[] = [];
  let bookmarks: ArticleSummary[] = [];
  let xConnected = false;
  let loadError: string | null = null;
  try {
    const [
      loadedArticles,
      loadedHighlights,
      loadedBriefs,
      loadedBookmarks,
      xConnection,
    ] = await Promise.all([
      readArticles(viewer.convex),
      readHighlights(viewer.convex).catch(() => []),
      readBriefs(viewer.convex),
      readBookmarks(viewer.convex),
      readXConnectionStatus(viewer.convex).catch(() => null),
    ]);
    articles = loadedArticles;
    highlights = loadedHighlights;
    briefs = loadedBriefs;
    bookmarks = loadedBookmarks;
    xConnected = xConnection !== null;
  } catch (error) {
    loadError = readerErrorMessage(error, "Could not load articles.");
  }

  return (
    <QueueView
      key={initialTab}
      articles={articles}
      highlights={highlights}
      briefs={briefs}
      bookmarks={bookmarks}
      xConnected={xConnected}
      initialTab={initialTab}
      loadError={loadError}
    />
  );
}

export default function SavedPage(props: PageProps<"/saved">) {
  return (
    <Suspense fallback={<SavedSkeleton />}>
      <SavedContent searchParams={props.searchParams} />
    </Suspense>
  );
}
