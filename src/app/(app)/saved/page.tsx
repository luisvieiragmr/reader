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

  let initialArticles: ArticleSummary[] | undefined;
  let initialHighlights: SavedHighlight[] | undefined;
  let initialBriefs: BriefSummary[] | undefined;
  let initialBookmarks: ArticleSummary[] | undefined;
  let initialXConnected: boolean | undefined;
  let loadError: string | null = null;
  try {
    if (initialTab === "saved") {
      initialArticles = await readArticles(viewer.convex);
    } else if (initialTab === "highlights") {
      initialHighlights = await readHighlights(viewer.convex);
    } else if (initialTab === "briefs") {
      initialBriefs = await readBriefs(viewer.convex);
    } else {
      const [loadedBookmarks, xConnection] = await Promise.all([
        readBookmarks(viewer.convex),
        readXConnectionStatus(viewer.convex).catch(() => null),
      ]);
      initialBookmarks = loadedBookmarks;
      initialXConnected = xConnection !== null;
    }
  } catch (error) {
    loadError = readerErrorMessage(error, "Could not load saved items.");
  }

  return (
    <QueueView
      key={initialTab}
      initialArticles={initialArticles}
      initialHighlights={initialHighlights}
      initialBriefs={initialBriefs}
      initialBookmarks={initialBookmarks}
      initialXConnected={initialXConnected}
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
