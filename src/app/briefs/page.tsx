import { Suspense } from "react";
import type { Metadata } from "next";
import { VStack } from "@astryxdesign/core/Stack";
import { BriefsView } from "@/components/briefs-view";
import { LoginSurface } from "@/components/login-surface";
import { Skeleton } from "@/components/ui/skeleton";
import { readerErrorMessage } from "@/lib/convex-request";
import type { ArticleSummary } from "@/lib/reader-api";
import { openViewer, readBriefs } from "@/lib/reader-server";

export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Research briefs — Queue",
  description: "Past research briefs synthesized from your reading history.",
};

function BriefsFallback() {
  return (
    <VStack
      as="main"
      gap={6}
      className="min-h-dvh bg-body px-5 pt-16 text-primary"
    >
      <Skeleton className="mx-auto h-10 w-40 rounded-lg bg-muted" />
      <VStack gap={4} className="mx-auto w-full max-w-xl">
        <Skeleton className="h-12 rounded-xl bg-muted" />
        <Skeleton className="h-12 rounded-xl bg-muted" />
        <Skeleton className="h-12 rounded-xl bg-muted" />
      </VStack>
    </VStack>
  );
}

async function BriefsContent() {
  const viewer = await openViewer();
  if (viewer.status !== "ready") {
    return <LoginSurface />;
  }

  let briefs: ArticleSummary[] = [];
  let loadError: string | null = null;
  try {
    briefs = await readBriefs(viewer.convex);
  } catch (error) {
    loadError = readerErrorMessage(error, "Could not load research briefs.");
  }

  return (
    <Suspense fallback={<BriefsFallback />}>
      <BriefsView briefs={briefs} loadError={loadError} />
    </Suspense>
  );
}

export default function BriefsPage() {
  return (
    <Suspense fallback={<BriefsFallback />}>
      <BriefsContent />
    </Suspense>
  );
}
