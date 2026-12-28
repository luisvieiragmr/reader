import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { AppChromeHidden } from "@/components/app-chrome";
import { ConvexAuthMismatch } from "@/components/convex-auth-mismatch";
import { LoginSurface } from "@/components/login-surface";
import { MagazinePrintStudio } from "@/components/magazine-print-studio";
import { MagazineSkeleton } from "@/components/page-skeletons";
import { loadPrintFonts } from "@/lib/magazine-print-fonts";
import { readerErrorMessage } from "@/lib/convex-request";
import {
  openViewer,
  readMagazineIssue,
  type MagazineIssueResult,
} from "@/lib/reader-server";

export const maxDuration = 60;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ issue: string }>;
}): Promise<Metadata> {
  const { issue: issueParam } = await params;
  const num = Number.parseInt(issueParam, 10);
  if (!Number.isFinite(num) || num < 1) {
    return { title: "Print Edition — Queue" };
  }
  return {
    title: `Print Edition · Issue ${String(num).padStart(2, "0")} — Queue`,
  };
}

async function MagazinePrintContent({
  params,
}: Pick<PageProps<"/magazine/[issue]/print">, "params">) {
  const { issue: issueParam } = await params;
  const num = Number.parseInt(issueParam, 10);
  if (!Number.isFinite(num) || num < 1) {
    notFound();
  }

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

  const hdrs = await headers();
  const host = hdrs.get("x-forwarded-host") ?? hdrs.get("host") ?? "localhost:3000";
  const proto = hdrs.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const siteOrigin = `${proto}://${host}`;

  let initialData: MagazineIssueResult | undefined;
  let loadError: string | null = null;
  try {
    initialData = await readMagazineIssue(viewer.convex, num);
  } catch (error) {
    loadError = readerErrorMessage(error, "Could not load issue for print.");
  }

  return (
    <AppChromeHidden>
      <MagazinePrintStudio
        issueNumber={num}
        fontCss={await loadPrintFonts()}
        initialData={initialData}
        siteOrigin={siteOrigin}
        loadError={loadError}
      />
    </AppChromeHidden>
  );
}

export default function MagazinePrintPage(
  props: PageProps<"/magazine/[issue]/print">,
) {
  return (
    <Suspense fallback={<MagazineSkeleton />}>
      <MagazinePrintContent params={props.params} />
    </Suspense>
  );
}
