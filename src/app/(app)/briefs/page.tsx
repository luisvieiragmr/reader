import { Suspense } from "react";
import type { Metadata } from "next";
import { AppChromeHidden } from "@/components/app-chrome";
import { BriefsView } from "@/components/briefs-view";
import { ConvexAuthMismatch } from "@/components/convex-auth-mismatch";
import { LoginSurface } from "@/components/login-surface";
import { BriefsSkeleton } from "@/components/page-skeletons";
import { readerErrorMessage } from "@/lib/convex-request";
import type { BriefSummary } from "@/lib/reader-api";
import { openViewer, readBriefs } from "@/lib/reader-server";

export const maxDuration = 60;

export const metadata: Metadata = {
  title: "Research briefs — Queue",
  description: "Past research briefs synthesized from your reading history.",
};

async function BriefsContent() {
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

  let briefs: BriefSummary[] = [];
  let loadError: string | null = null;
  try {
    briefs = await readBriefs(viewer.convex);
  } catch (error) {
    loadError = readerErrorMessage(error, "Could not load research briefs.");
  }

  return <BriefsView briefs={briefs} loadError={loadError} />;
}

export default function BriefsPage() {
  return (
    <Suspense fallback={<BriefsSkeleton />}>
      <BriefsContent />
    </Suspense>
  );
}
