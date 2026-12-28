import { Suspense } from "react";
import type { Metadata } from "next";
import { AppChromeHidden } from "@/components/app-chrome";
import { ConvexAuthMismatch } from "@/components/convex-auth-mismatch";
import { LoginSurface } from "@/components/login-surface";
import { MagazineReader } from "@/components/magazine-reader";
import { MagazineSkeleton } from "@/components/page-skeletons";
import { readerErrorMessage } from "@/lib/convex-request";
import type { MagazinePieceHighlights } from "@/lib/reader-api";
import {
  openViewer,
  readMagazineIssue,
  readMagazineIssueHighlights,
  readMagazineIssues,
  type MagazineIssueList,
  type MagazineIssueResult,
} from "@/lib/reader-server";

export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Magazine — Queue",
  description:
    "Your weekly Friday magazine assembled from saved articles, bookmarks, briefs, sources, and highlights.",
};

async function MagazineContent({
  searchParams,
}: Pick<PageProps<"/magazine">, "searchParams">) {
  const resolvedSearch = await searchParams;
  const initialHighlightId =
    typeof resolvedSearch.highlight === "string"
      ? resolvedSearch.highlight
      : undefined;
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

  let initialData: MagazineIssueResult | undefined;
  let initialIssues: MagazineIssueList | undefined;
  let initialHighlightsByPiece: MagazinePieceHighlights[] | undefined;
  let loadError: string | null = null;
  try {
    [initialData, initialIssues] = await Promise.all([
      readMagazineIssue(viewer.convex),
      readMagazineIssues(viewer.convex),
    ]);
    if (initialData?.issue) {
      initialHighlightsByPiece = await readMagazineIssueHighlights(
        viewer.convex,
        initialData.issue._id,
      ).catch(() => []);
    }
  } catch (error) {
    loadError = readerErrorMessage(error, "Could not load magazine.");
  }

  return (
    <MagazineReader
      initialData={initialData}
      initialIssues={initialIssues}
      initialHighlightsByPiece={initialHighlightsByPiece}
      initialHighlightId={initialHighlightId}
      loadError={loadError}
    />
  );
}

export default function MagazinePage(props: PageProps<"/magazine">) {
  return (
    <Suspense fallback={<MagazineSkeleton />}>
      <MagazineContent searchParams={props.searchParams} />
    </Suspense>
  );
}
