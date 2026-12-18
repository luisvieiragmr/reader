import { Suspense } from "react";
import type { Metadata } from "next";
import { AppChromeHidden } from "@/components/app-chrome";
import { ConvexAuthMismatch } from "@/components/convex-auth-mismatch";
import { HomeView } from "@/components/home-view";
import { LandingPage } from "@/components/landing/landing-page";
import { HomeSkeleton } from "@/components/page-skeletons";
import { readerErrorMessage } from "@/lib/convex-request";
import type {
  ArticleSummary,
  BriefSummary,
  FindSummary,
} from "@/lib/reader-api";
import {
  openViewer,
  readArticles,
  readFinds,
  readRecentBriefs,
} from "@/lib/reader-server";

export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Queue — A quiet place to read",
  description:
    "Save articles, follow sources you trust, and read them in a quiet editorial view. Research briefs and an OAuth MCP server for your agents.",
  openGraph: {
    title: "Queue — A quiet place to read",
    description:
      "Save articles, follow sources you trust, and read them in a quiet editorial view. Research briefs and an OAuth MCP server for your agents.",
  },
};

async function HomeContent() {
  const viewer = await openViewer();
  if (viewer.status === "signed-out") {
    return (
      <AppChromeHidden>
        <LandingPage />
      </AppChromeHidden>
    );
  }
  if (viewer.status === "missing-convex-token") {
    return <ConvexAuthMismatch />;
  }

  let finds: FindSummary[] = [];
  let articles: ArticleSummary[] = [];
  let briefs: BriefSummary[] = [];
  let loadError: string | null = null;
  try {
    [finds, articles, briefs] = await Promise.all([
      readFinds(viewer.convex),
      readArticles(viewer.convex),
      readRecentBriefs(viewer.convex, 3),
    ]);
  } catch (error) {
    loadError = readerErrorMessage(error, "Could not collect articles.");
  }

  return (
    <HomeView
      finds={finds}
      articles={articles}
      briefs={briefs}
      loadError={loadError}
    />
  );
}

export default function Home() {
  return (
    <Suspense fallback={<HomeSkeleton />}>
      <HomeContent />
    </Suspense>
  );
}
