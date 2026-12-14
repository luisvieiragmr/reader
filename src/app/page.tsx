import { Suspense } from "react";
import type { Metadata } from "next";
import { LandingPage } from "@/components/landing/landing-page";
import { HomeView } from "@/components/home-view";
import { Skeleton } from "@/components/ui/skeleton";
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

function HomeFallback() {
  return (
    <main className="flex min-h-dvh flex-col bg-body px-5 pt-16 text-primary">
      <Skeleton className="mx-auto mb-6 h-10 w-40 rounded-lg bg-muted" />
      <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
        <Skeleton className="h-12 rounded-xl bg-muted" />
        <Skeleton className="h-12 rounded-xl bg-muted" />
        <Skeleton className="h-12 rounded-xl bg-muted" />
      </div>
    </main>
  );
}

function ConvexAuthMismatch() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-body px-6 text-center text-primary">
      <p className="font-serif text-[1.7rem] font-semibold tracking-[-0.04em]">
        Q
      </p>
      <p className="mt-3 max-w-md text-[15px] leading-6 text-secondary">
        Signed in with Clerk, but Convex has not accepted the session token yet.
        Create the Clerk JWT template named{" "}
        <span className="text-primary">convex</span> (or enable the Convex
        integration), then reload.
      </p>
    </main>
  );
}

async function HomeContent() {
  const viewer = await openViewer();
  if (viewer.status === "signed-out") {
    return <LandingPage />;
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
    <Suspense fallback={<HomeFallback />}>
      <HomeContent />
    </Suspense>
  );
}
