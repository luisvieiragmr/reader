import { Suspense } from "react";
import { AppChromeHidden } from "@/components/app-chrome";
import { ConvexAuthMismatch } from "@/components/convex-auth-mismatch";
import { LoginSurface } from "@/components/login-surface";
import { ReaderSkeleton } from "@/components/page-skeletons";
import { ReaderView } from "@/components/reader-view";
import { readerErrorMessage } from "@/lib/convex-request";
import type {
  ArticleDetail,
  ArticleHighlight,
  BriefProvenance,
  RelatedDocument,
} from "@/lib/reader-api";
import {
  openViewer,
  readArticle,
  readArticleHighlights,
  readBriefProvenance,
  readRelatedArticles,
} from "@/lib/reader-server";

export const maxDuration = 60;

async function ReadContent({
  params,
  searchParams,
}: Pick<PageProps<"/read/[id]">, "params" | "searchParams">) {
  const [{ id }, resolvedSearch] = await Promise.all([params, searchParams]);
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

  let article: ArticleDetail | null = null;
  let provenance: BriefProvenance | null = null;
  let highlights: ArticleHighlight[] = [];
  let related: RelatedDocument[] = [];
  let loadError: string | null = null;
  try {
    const [loadedArticle, loadedHighlights, loadedRelated] = await Promise.all([
      readArticle(viewer.convex, id),
      readArticleHighlights(viewer.convex, id).catch(() => []),
      readRelatedArticles(viewer.convex, id).catch(() => []),
    ]);
    article = loadedArticle;
    highlights = loadedHighlights;
    related = loadedRelated;
    provenance =
      article?.origin === "brief"
        ? await readBriefProvenance(viewer.convex, article._id).catch(
            () => null,
          )
        : null;
  } catch (error) {
    loadError = readerErrorMessage(error, "Could not load that article.");
  }

  return (
    <ReaderView
      key={article?._id ?? id}
      article={article}
      provenance={provenance}
      initialHighlights={highlights}
      initialRelated={related}
      initialHighlightId={initialHighlightId}
      loadError={loadError}
    />
  );
}

export default function ReadPage(props: PageProps<"/read/[id]">) {
  return (
    <Suspense fallback={<ReaderSkeleton />}>
      <ReadContent params={props.params} searchParams={props.searchParams} />
    </Suspense>
  );
}
