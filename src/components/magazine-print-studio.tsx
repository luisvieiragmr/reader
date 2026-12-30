"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  Download,
  FileText,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Printer,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { Button } from "@astryxdesign/core/Button";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Selector } from "@astryxdesign/core/Selector";
import { Text } from "@astryxdesign/core/Text";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { ConvexAuthMismatch } from "@/components/convex-auth-mismatch";
import {
  buildStandalonePrintHtmlDocument,
  type PrintIssueInput,
} from "@/lib/magazine-print-document";
import { generateColophonQrSvg } from "@/lib/magazine-qr";
import {
  inferDefaultPrintRole,
  type MagazinePrintRole,
} from "../../shared/magazine-graphics";
import {
  calculatePrintImposition,
  curatePrintPieces,
  type PrintBinding,
  type PrintLayout,
  type PrintPieceInput,
} from "../../shared/magazine-print";

type PrintStudioData = {
  issue: PrintIssueInput & {
    _id: Id<"magazineIssues">;
    status: "planning" | "writing" | "illustrating" | "ready" | "failed";
    printStatus?: "idle" | "preparing" | "ready" | "failed";
    printPreparedAt?: number;
    printError?: string;
  };
  pieces: Array<
    PrintPieceInput & {
      _id: Id<"magazinePieces">;
    }
  >;
};

type StudioView = "spreads" | "single" | "cover";

const ROLE_OPTIONS: Array<{
  value: Exclude<MagazinePrintRole, "marginalia">;
  label: string;
}> = [
  { value: "feature", label: "Feature" },
  { value: "dispatch", label: "Dispatch" },
  { value: "digital_only", label: "Digital" },
];

function printEditionInBrowser(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.title = "Queue PDF export";
    frame.className =
      "pointer-events-none fixed inset-0 -z-10 h-screen w-full opacity-0";
    frame.tabIndex = -1;
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error("Timed out preparing the print document."));
    }, 45000);

    function cleanup() {
      window.clearTimeout(timeout);
      window.removeEventListener("message", onReady);
      frame.remove();
    }
    function onReady(event: MessageEvent) {
      const win = frame.contentWindow;
      if (!win || event.source !== win) return;
      if (event.data?.type === "queue-paged-error") {
        cleanup();
        reject(
          new Error(event.data.error || "Could not paginate the document."),
        );
      } else if (event.data?.type === "queue-paged-ready") {
        window.clearTimeout(timeout);
        window.removeEventListener("message", onReady);
        win.addEventListener("afterprint", cleanup, { once: true });
        win.print();
        resolve();
      }
    }
    window.addEventListener("message", onReady);
    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
}

export function MagazinePrintStudio({
  issueNumber,
  initialData,
  fontCss,
  siteOrigin,
  loadError = null,
}: {
  issueNumber: number;
  fontCss: string;
  initialData?: PrintStudioData | null;
  siteOrigin: string;
  loadError?: string | null;
}) {
  const { isLoading: isAuthLoading, isAuthenticated } = useConvexAuth();
  const [watchLive, setWatchLive] = useState(false);
  const needsLiveIssue =
    watchLive ||
    initialData === undefined ||
    initialData?.issue?.status === "planning" ||
    initialData?.issue?.status === "writing" ||
    initialData?.issue?.status === "illustrating" ||
    initialData?.issue?.printStatus === "preparing";
  const liveData = useQuery(
    api.magazine.getIssue,
    isAuthenticated && needsLiveIssue ? { issueNumber } : "skip",
  );
  const preparePrintMutation = useMutation(api.magazine.preparePrintEdition);
  const updatePieceRoleMutation = useMutation(
    api.magazine.updatePiecePrintRole,
  );

  const data = (liveData !== undefined ? liveData : initialData) as
    PrintStudioData | null | undefined;
  const issue = data?.issue ?? null;
  const pieces = useMemo(() => data?.pieces ?? [], [data?.pieces]);

  const [view, setView] = useState<StudioView>("spreads");
  const [binding, setBinding] = useState<PrintBinding>("saddle_stitch");
  const [bleed, setBleed] = useState(true);
  const [cropMarks, setCropMarks] = useState(false);
  const [paperTint, setPaperTint] = useState(true);
  const [zoom, setZoom] = useState(0.84);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [roleOverrides, setRoleOverrides] = useState<
    Record<string, MagazinePrintRole>
  >({});
  const [leadId, setLeadId] = useState<string>();
  const [layouts, setLayouts] = useState<Record<string, PrintLayout>>({});
  const [qrSvg, setQrSvg] = useState<string>("");
  const [measuredProof, setMeasuredProof] = useState("");
  const [measuredRawPages, setMeasuredRawPages] = useState<number | null>(null);
  const [settledHtml, setSettledHtml] = useState<string>("");
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [prepBusy, setPrepBusy] = useState(false);
  const [exportingPart, setExportingPart] = useState<
    "proof" | "interior" | "cover" | null
  >(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const issuePad = String(issueNumber).padStart(2, "0");
  const digitalIssueUrl = `${siteOrigin.replace(/\/$/, "")}/magazine/${issueNumber}`;

  useEffect(() => {
    let active = true;
    generateColophonQrSvg(digitalIssueUrl).then((svg) => {
      if (active) {
        setQrSvg(svg);
      }
    });
    return () => {
      active = false;
    };
  }, [digitalIssueUrl]);

  const curated = useMemo(
    () => curatePrintPieces(pieces, roleOverrides, leadId),
    [pieces, roleOverrides, leadId],
  );

  const editionOptions = useMemo(
    () => ({
      binding,
      bleed,
      cropMarks,
      leadId,
      layouts,
      roleOverrides,
      digitalIssueUrl,
      qrSvgMarkup: qrSvg,
    }),
    [
      binding,
      bleed,
      cropMarks,
      leadId,
      layouts,
      roleOverrides,
      digitalIssueUrl,
      qrSvg,
    ],
  );

  // Compare the actual document, since fresh Convex results can have identical
  // content and the browser won't reload an unchanged srcDoc.
  const singlePage = view === "single";
  const proofHtml = useMemo(
    () =>
      issue
        ? buildStandalonePrintHtmlDocument(
            issue,
            pieces,
            {
              ...editionOptions,
              part: "proof",
              paperTintPreview: paperTint,
              spreadMode: singlePage ? "single" : "spreads",
              previewZoom: zoom,
            },
            {
              fontCss,
              pagedJsUrl: "/vendor/paged.min.js",
              screenPreview: true,
            },
          )
        : "",
    [issue, pieces, editionOptions, paperTint, singlePage, zoom, fontCss],
  );

  const isSignatureMeasured =
    measuredProof === proofHtml && measuredRawPages !== null;
  // Measure the interior first, even if a cover is already on screen when
  // a new illustration arrives. A guessed spine width must never go to print.
  const previewPart =
    view === "cover" && isSignatureMeasured ? "cover" : "proof";
  const estimatedRawPages = useMemo(() => {
    const featureWords = curated.features.reduce(
      (sum, p) => sum + p.wordCount,
      0,
    );
    const plates = curated.features.filter((p) => Boolean(p.artUrl)).length;
    const approx =
      6 +
      plates +
      Math.ceil(featureWords / 340) +
      (curated.dispatches.length > 0 ? 2 : 0) +
      (curated.marginalia ? 2 : 0);
    return Math.max(8, approx);
  }, [curated]);

  const activeRawPages = isSignatureMeasured
    ? measuredRawPages
    : estimatedRawPages;
  const imposition = useMemo(
    () =>
      calculatePrintImposition({
        rawInteriorPages: activeRawPages,
        binding,
        bleedMm: bleed ? 3 : 0,
      }),
    [activeRawPages, binding, bleed],
  );

  const previewHtml = useMemo(() => {
    if (!issue || previewPart === "proof") return proofHtml;
    return buildStandalonePrintHtmlDocument(
      issue,
      pieces,
      {
        ...editionOptions,
        part: "cover",
        spineWidthMm: imposition.spineWidthMm,
        showFoldGuides: true,
        previewZoom: zoom,
      },
      { fontCss, screenPreview: true },
    );
  }, [
    issue,
    pieces,
    editionOptions,
    imposition.spineWidthMm,
    previewPart,
    proofHtml,
    fontCss,
    zoom,
  ]);

  const previewBusy = Boolean(previewHtml) && settledHtml !== previewHtml;

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.source !== iframeRef.current?.contentWindow) return;
      const payload = event.data as {
        type?: string;
        totalPages?: number;
        rawInteriorPages?: number;
        error?: string;
      } | null;
      if (!payload || typeof payload !== "object") {
        return;
      }
      if (payload.type === "queue-paged-ready") {
        setSettledHtml(previewHtml);
        setPreviewError(null);
        if (
          previewPart !== "cover" &&
          typeof payload.rawInteriorPages === "number"
        ) {
          setMeasuredProof(previewHtml);
          setMeasuredRawPages(payload.rawInteriorPages);
        }
      } else if (payload.type === "queue-paged-error") {
        setSettledHtml(previewHtml);
        setPreviewError(payload.error || "Could not paginate preview.");
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [previewPart, previewHtml]);

  const handlePieceRoleChange = useCallback(
    async (
      pieceId: Id<"magazinePieces">,
      nextRole: Exclude<MagazinePrintRole, "marginalia">,
    ) => {
      setView((current) => (current === "cover" ? "spreads" : current));
      setRoleOverrides((prev) => ({ ...prev, [pieceId]: nextRole }));
      if (!isAuthenticated) {
        return;
      }
      try {
        await updatePieceRoleMutation({ pieceId, printRole: nextRole });
      } catch (error) {
        setActionMessage(
          error instanceof Error
            ? error.message
            : "Could not save print curation change.",
        );
      }
    },
    [isAuthenticated, updatePieceRoleMutation],
  );

  const handlePreparePrint = useCallback(
    async (forceRegenerateGraphics = false) => {
      if (!issue || !isAuthenticated) {
        return;
      }
      setPrepBusy(true);
      setActionMessage(null);
      setWatchLive(true);
      try {
        await preparePrintMutation({
          issueId: issue._id,
          forceRegenerateGraphics,
        });
      } catch (error) {
        setActionMessage(
          error instanceof Error
            ? error.message
            : "Could not start print preparation.",
        );
      } finally {
        setPrepBusy(false);
      }
    },
    [issue, isAuthenticated, preparePrintMutation],
  );

  const handleBrowserPrint = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) {
      return;
    }
    win.focus();
    win.print();
  }, []);

  const handleDownloadPdf = useCallback(
    async (part: "proof" | "interior" | "cover") => {
      if (!issue) {
        return;
      }
      setExportingPart(part);
      setActionMessage(null);
      try {
        const params = new URLSearchParams({
          part,
          binding,
          bleed: bleed ? "1" : "0",
          marks: cropMarks ? "1" : "0",
        });
        if (leadId) params.set("lead", leadId);
        for (const [id, layout] of Object.entries(layouts)) {
          params.set(`layout.${id}`, layout);
        }
        if (part === "cover" && isSignatureMeasured) {
          params.set("interiorPages", String(imposition.totalInteriorPages));
        }
        const rolePairs = Object.entries(roleOverrides).map(
          ([id, role]) => `${id}:${role}`,
        );
        if (rolePairs.length > 0) {
          params.set("roles", rolePairs.join(","));
        }

        const response = await fetch(
          `/api/magazine/${issue.issueNumber}/pdf?${params.toString()}`,
          { credentials: "same-origin" },
        );

        if (!response.ok) {
          const errBody = (await response.json().catch(() => null)) as {
            error?: string;
            fallback?: string;
          } | null;
          if (
            response.status === 501 &&
            errBody?.fallback === "browser_print"
          ) {
            setActionMessage(
              "Opening the " + part + " in your browser’s print dialog.",
            );
            // The currently visible proof includes four extra cover surfaces.
            // Generate the requested part even when the server has no Chrome.
            const html = buildStandalonePrintHtmlDocument(
              issue,
              pieces,
              {
                ...editionOptions,
                part,
                spineWidthMm: imposition.spineWidthMm,
              },
              { fontCss, pagedJsUrl: "/vendor/paged.min.js" },
            );
            await printEditionInBrowser(html);
            return;
          }
          throw new Error(errBody?.error || "Could not generate press PDF.");
        }

        const blob = await response.blob();
        const disposition = response.headers.get("Content-Disposition") ?? "";
        const match = disposition.match(/filename="([^"]+)"/);
        const filename = match?.[1] || `queue-issue-${issuePad}-a5-${part}.pdf`;

        const objectUrl = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = objectUrl;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
      } catch (error) {
        setActionMessage(
          error instanceof Error ? error.message : "Could not download PDF.",
        );
      } finally {
        setExportingPart(null);
      }
    },
    [
      issue,
      binding,
      bleed,
      cropMarks,
      imposition.totalInteriorPages,
      imposition.spineWidthMm,
      roleOverrides,
      leadId,
      layouts,
      isSignatureMeasured,
      issuePad,
      pieces,
      editionOptions,
      fontCss,
    ],
  );

  if (loadError && data === undefined) {
    return (
      <VStack
        gap={4}
        hAlign="center"
        vAlign="center"
        className="min-h-dvh bg-background px-6 text-center"
      >
        <Text as="p" className="max-w-md text-sm text-destructive" role="alert">
          {loadError}
        </Text>
        <Link
          href={`/magazine/${issueNumber}`}
          className="text-sm underline underline-offset-4"
        >
          Back to Issue {issuePad}
        </Link>
      </VStack>
    );
  }

  if (data === undefined) {
    if (!isAuthLoading && !isAuthenticated) {
      return <ConvexAuthMismatch />;
    }
    return (
      <VStack
        gap={3}
        hAlign="center"
        vAlign="center"
        className="min-h-dvh bg-background"
      >
        <Loader2 className="size-5 animate-spin text-muted-foreground" />
      </VStack>
    );
  }

  if (!issue) {
    return (
      <VStack
        gap={4}
        hAlign="center"
        vAlign="center"
        className="min-h-dvh bg-background px-6 text-center"
      >
        <Text as="p" className="font-serif text-xl">
          Issue {issuePad} was not found.
        </Text>
        <Link
          href="/magazine"
          className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
        >
          Return to Magazine
        </Link>
      </VStack>
    );
  }

  const isPreparingPrint = prepBusy || issue.printStatus === "preparing";
  const missingGraphicsOrPlates =
    !issue.printPreparedAt ||
    curated.features.some((p) => !p.artUrl) ||
    !pieces.some((p) => Boolean(p.graphic));
  const graphicsCount = pieces.filter((p) => Boolean(p.graphic)).length;
  const platesCount = curated.features.filter((p) => Boolean(p.artUrl)).length;
  const displayPageCount = imposition.totalInteriorPages + 4;

  return (
    <section className="flex min-h-dvh flex-col bg-background text-foreground">
      {/* Studio Top Bar */}
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card/95 px-4 py-2.5 backdrop-blur">
        <HStack gap={3} vAlign="center" className="min-w-0">
          <Link
            href={`/magazine/${issue.issueNumber}`}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" strokeWidth={1.8} />
            <span>Issue {issuePad}</span>
          </Link>
          <button
            type="button"
            onClick={() => setSidebarOpen((open) => !open)}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <SlidersHorizontal className="size-3.5" strokeWidth={1.7} />
            <span>Curation</span>
          </button>
          <VStack gap={0} className="min-w-0">
            <Text
              as="p"
              className="truncate font-serif text-sm leading-tight text-foreground"
            >
              {issue.title}
            </Text>
            <Text as="p" className="text-xs text-muted-foreground">
              A5 Digest (148 × 210 mm) ·{" "}
              {view === "cover"
                ? `Cover wrap ${imposition.coverWrapMm.width} × ${imposition.coverWrapMm.height} mm`
                : isSignatureMeasured
                  ? `${displayPageCount} pages · ${imposition.totalInteriorPages} interior`
                  : "Measuring pages…"}
              {binding === "perfect_bound"
                ? ` · ${imposition.spineWidthMm} mm spine`
                : " · Saddle Stitch"}
            </Text>
          </VStack>
        </HStack>

        {/* View Switcher */}
        <HStack
          gap={1}
          vAlign="center"
          className="rounded-lg border border-border bg-secondary p-0.5"
        >
          {(
            [
              { id: "spreads", label: "Spreads", icon: BookOpen },
              { id: "single", label: "Pages", icon: FileText },
              { id: "cover", label: "Cover Wrap", icon: LayoutGrid },
            ] as const
          ).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors ${
                view === id
                  ? "bg-card text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="size-3.5" strokeWidth={1.7} />
              <span>{label}</span>
            </button>
          ))}
        </HStack>

        {/* Export Actions */}
        <HStack gap={2} vAlign="center" className="flex-wrap">
          {missingGraphicsOrPlates ? (
            <Button
              label={
                isPreparingPrint ? "Preparing Print…" : "Prepare Print Edition"
              }
              size="sm"
              isLoading={isPreparingPrint}
              onClick={() => handlePreparePrint(false)}
            />
          ) : null}

          <button
            type="button"
            disabled={exportingPart !== null}
            onClick={() => handleDownloadPdf("interior")}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {exportingPart === "interior" ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Download className="size-3.5" strokeWidth={1.8} />
            )}
            <span>Interior PDF</span>
          </button>

          <button
            type="button"
            disabled={exportingPart !== null || !isSignatureMeasured}
            onClick={() => handleDownloadPdf("cover")}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
          >
            {exportingPart === "cover" ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Download className="size-3.5" strokeWidth={1.8} />
            )}
            <span>Cover PDF</span>
          </button>

          <button
            type="button"
            disabled={exportingPart !== null}
            onClick={() => handleDownloadPdf("proof")}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            {exportingPart === "proof" ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <FileText className="size-3.5" strokeWidth={1.7} />
            )}
            <span>Full Proof</span>
          </button>

          <button
            type="button"
            disabled={
              previewBusy || !isSignatureMeasured || Boolean(previewError)
            }
            onClick={handleBrowserPrint}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            title="Print or Save as PDF directly from your browser"
          >
            <Printer className="size-3.5" strokeWidth={1.7} />
            <span>Browser Print</span>
          </button>
        </HStack>
      </header>

      {/* Main Split Workspace */}
      <section className="flex min-h-0 flex-1">
        {sidebarOpen ? (
          <aside className="flex w-80 shrink-0 flex-col gap-5 overflow-y-auto border-r border-border bg-sidebar p-4 text-xs">
            {/* Preparation Status & Graphics Enrichment */}
            <VStack
              gap={3}
              className="rounded-xl border border-border bg-card p-3.5"
            >
              <HStack hAlign="between" vAlign="center">
                <Text
                  as="p"
                  className="text-xs font-semibold uppercase tracking-widest text-muted-foreground"
                >
                  Print Enrichment
                </Text>
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  {isPreparingPrint ? (
                    <>
                      <Loader2 className="size-3 animate-spin" />
                      <span>Working…</span>
                    </>
                  ) : issue.printPreparedAt ? (
                    <>
                      <Check className="size-3 text-foreground" />
                      <span>Prepared</span>
                    </>
                  ) : (
                    <span>Auto-inferred</span>
                  )}
                </span>
              </HStack>
              <Text
                as="p"
                className="text-xs leading-relaxed text-muted-foreground"
              >
                {platesCount}/{curated.features.length} feature plates ·{" "}
                {graphicsCount} vector graphic{graphicsCount === 1 ? "" : "s"} ·{" "}
                {issue.openQuestions?.length ?? 2} closing questions.
              </Text>
              <HStack gap={2} className="pt-1">
                <button
                  type="button"
                  disabled={isPreparingPrint}
                  onClick={() => handlePreparePrint(false)}
                  className="inline-flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border bg-secondary px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-50"
                >
                  <Sparkles className="size-3.5" strokeWidth={1.7} />
                  <span>
                    {missingGraphicsOrPlates
                      ? "Enrich & Illustrate"
                      : "Fill Missing Art"}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={isPreparingPrint}
                  onClick={() => handlePreparePrint(true)}
                  className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-border px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                  title="Regenerate decks, pull quotes, vector graphics, and open questions"
                >
                  <RefreshCw className="size-3.5" strokeWidth={1.7} />
                  <span>Refresh</span>
                </button>
              </HStack>
              {issue.printError ? (
                <Text as="p" className="text-xs text-destructive">
                  {issue.printError}
                </Text>
              ) : null}
            </VStack>

            {/* Dual Curation Controls */}
            <VStack gap={3}>
              <HStack hAlign="between" vAlign="center">
                <Text
                  as="p"
                  className="text-xs font-semibold uppercase tracking-widest text-muted-foreground"
                >
                  Print Cut ({curated.features.length}F ·{" "}
                  {curated.dispatches.length}D)
                </Text>
                <Text as="p" className="text-xs text-muted-foreground">
                  {curated.digitalOnly.length} digital-only
                </Text>
              </HStack>

              {curated.features.length > 1 ? (
                <Selector
                  label="Lead story"
                  size="sm"
                  value={curated.features[0]._id}
                  options={curated.features.map((feature) => ({
                    label: feature.title,
                    value: feature._id,
                  }))}
                  onChange={(id) => {
                    setLeadId(id);
                    if (view === "cover") setView("spreads");
                  }}
                  description="Lead and layout choices apply to this preview and its downloads."
                />
              ) : null}
              <VStack as="ol" gap={2} className="list-none p-0">
                {pieces.map((piece) => {
                  const currentRole =
                    piece.kind === "marginalia"
                      ? "marginalia"
                      : (roleOverrides[piece._id] ??
                        piece.printRole ??
                        inferDefaultPrintRole(piece));

                  return (
                    <li key={piece._id} className="border-b border-border py-3">
                      <Text
                        as="p"
                        className="line-clamp-2 font-serif text-sm leading-snug text-foreground"
                      >
                        {piece.title}
                      </Text>
                      <HStack
                        gap={2}
                        vAlign="center"
                        className="mt-1 text-xs text-muted-foreground"
                      >
                        <span className="capitalize">{piece.kind}</span>
                        <span>·</span>
                        <span>{piece.wordCount}w</span>
                        {piece.artUrl ? (
                          <span className="inline-flex items-center gap-0.5 text-foreground">
                            <ImageIcon className="size-3" />
                            <span>Plate</span>
                          </span>
                        ) : null}
                        {piece.graphic ? (
                          <span className="font-mono text-foreground">SVG</span>
                        ) : null}
                      </HStack>

                      {piece.kind === "marginalia" ? (
                        <Text
                          as="p"
                          className="mt-2 text-xs uppercase tracking-wider text-muted-foreground"
                        >
                          Included as Marginalia spread
                        </Text>
                      ) : (
                        <HStack
                          gap={1}
                          className="mt-2 rounded-lg border border-border bg-secondary p-0.5"
                        >
                          {ROLE_OPTIONS.map((option) => {
                            const active = currentRole === option.value;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                onClick={() =>
                                  handlePieceRoleChange(piece._id, option.value)
                                }
                                className={`h-6 flex-1 cursor-pointer rounded-md text-xs font-medium transition-colors ${
                                  active
                                    ? "bg-card text-foreground shadow-xs"
                                    : "text-muted-foreground hover:text-foreground"
                                }`}
                              >
                                {option.label}
                              </button>
                            );
                          })}
                        </HStack>
                      )}
                      {currentRole === "feature" && piece.artUrl ? (
                        <VStack gap={1} className="mt-2">
                          <Selector
                            size="sm"
                            label="Opening layout"
                            value={layouts[piece._id] ?? "auto"}
                            options={[
                              { value: "auto", label: "Automatic" },
                              { value: "spread", label: "Two-page opener" },
                              { value: "portrait", label: "Art facing text" },
                              { value: "type", label: "Type only" },
                            ]}
                            onChange={(value) => {
                              setLayouts((current) => ({
                                ...current,
                                [piece._id]: value as PrintLayout,
                              }));
                              if (view === "cover") setView("spreads");
                            }}
                          />
                        </VStack>
                      ) : null}
                    </li>
                  );
                })}
              </VStack>
            </VStack>

            {/* A5 Press Specifications */}
            <VStack
              gap={3}
              className="rounded-xl border border-border bg-card p-3.5"
            >
              <Text
                as="p"
                className="text-xs font-semibold uppercase tracking-widest text-muted-foreground"
              >
                A5 Press Specs (EU / UK)
              </Text>

              <HStack
                gap={1}
                className="rounded-lg border border-border bg-secondary p-0.5"
              >
                {(
                  [
                    { id: "saddle_stitch", label: "Saddle Stitch" },
                    { id: "perfect_bound", label: "Perfect Bound" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setBinding(item.id)}
                    className={`h-7 flex-1 cursor-pointer rounded-md text-xs font-medium transition-colors ${
                      binding === item.id
                        ? "bg-card text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </HStack>

              <VStack gap={2} className="text-xs text-foreground">
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <span>3 mm press bleed</span>
                  <input
                    type="checkbox"
                    checked={bleed}
                    onChange={(e) => {
                      setBleed(e.target.checked);
                    }}
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <span>Crop marks (proof / interior)</span>
                  <input
                    type="checkbox"
                    checked={cropMarks}
                    disabled={!bleed}
                    onChange={(e) => setCropMarks(e.target.checked)}
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-2">
                  <span>Warm archival paper preview</span>
                  <input
                    type="checkbox"
                    checked={paperTint}
                    onChange={(e) => setPaperTint(e.target.checked)}
                  />
                </label>
                <label className="flex items-center justify-between gap-2 pt-1">
                  <span>Preview zoom ({Math.round(zoom * 100)}%)</span>
                  <input
                    type="range"
                    min={0.55}
                    max={1.15}
                    step={0.05}
                    value={zoom}
                    onChange={(e) => setZoom(Number.parseFloat(e.target.value))}
                    className="w-24"
                  />
                </label>
              </VStack>

              <VStack
                gap={1.5}
                className="border-t border-border pt-2.5 text-xs text-muted-foreground"
              >
                <HStack hAlign="between">
                  <span>Trim size</span>
                  <span className="font-mono text-foreground">
                    148 × 210 mm (A5)
                  </span>
                </HStack>
                <HStack hAlign="between">
                  <span>PDF page size</span>
                  <span className="font-mono text-foreground">
                    {imposition.pageWithBleedMm.width} ×{" "}
                    {imposition.pageWithBleedMm.height} mm
                  </span>
                </HStack>
                <HStack hAlign="between">
                  <span>Notes added for binding</span>
                  <span className="font-mono text-foreground">
                    +{imposition.notesPagesAdded} page
                    {imposition.notesPagesAdded === 1 ? "" : "s"} →{" "}
                    {imposition.totalInteriorPages}p
                  </span>
                </HStack>
                <HStack hAlign="between">
                  <span>Cover wrap</span>
                  <span className="font-mono text-foreground">
                    {imposition.coverWrapMm.width} ×{" "}
                    {imposition.coverWrapMm.height} mm
                  </span>
                </HStack>
                {binding === "perfect_bound" ? (
                  <HStack hAlign="between">
                    <span>Spine (90gsm uncoated)</span>
                    <span className="font-mono text-foreground">
                      {imposition.spineWidthMm} mm
                    </span>
                  </HStack>
                ) : null}
              </VStack>

              {imposition.warnings.map((warning, idx) => (
                <HStack
                  key={idx}
                  gap={2}
                  vAlign="start"
                  className="rounded-lg border border-destructive/30 bg-destructive/10 p-2.5 text-xs leading-snug text-destructive"
                >
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                  <span>{warning}</span>
                </HStack>
              ))}
            </VStack>

            {/* Upload Quick Checklist for Mixam UK/EU & Lulu EU */}
            <VStack
              gap={1.5}
              className="px-1 text-xs leading-relaxed text-muted-foreground"
            >
              <Text
                as="p"
                className="text-xs font-semibold uppercase tracking-widest text-foreground"
              >
                Recommended Stock (Mixam / Lulu)
              </Text>
              <Text as="p">
                Interior: 90–100 gsm uncoated or silk paper (A5 portrait, 3 mm
                bleed).
              </Text>
              <Text as="p">
                Cover: 250–300 gsm matte or uncoated card. Upload Interior PDF +
                Cover PDF directly to Lulu EU or Mixam UK/EU.
              </Text>
            </VStack>
          </aside>
        ) : null}

        {/* Live Paged.js Spread Viewport */}
        <section className="relative flex min-h-0 flex-1 flex-col bg-secondary">
          {actionMessage ? (
            <HStack
              hAlign="between"
              vAlign="center"
              className="border-b border-border bg-card px-4 py-2 text-xs text-foreground"
            >
              <span>{actionMessage}</span>
              <button
                type="button"
                onClick={() => setActionMessage(null)}
                className="cursor-pointer text-xs underline underline-offset-4"
              >
                Dismiss
              </button>
            </HStack>
          ) : null}

          {previewBusy ? (
            <HStack
              gap={2}
              vAlign="center"
              className="pointer-events-none absolute right-5 top-4 z-10 rounded-full border border-border bg-card/95 px-3 py-1.5 text-xs text-foreground shadow-sm"
            >
              <Loader2 className="size-3.5 animate-spin" />
              <span>Typesetting A5 spreads…</span>
            </HStack>
          ) : null}

          {previewError ? (
            <VStack
              gap={2}
              hAlign="center"
              vAlign="center"
              className="p-8 text-center text-sm text-destructive"
            >
              <Text as="p">{previewError}</Text>
            </VStack>
          ) : null}

          <iframe
            key={previewPart}
            ref={iframeRef}
            title={`Queue Issue ${issuePad} A5 Print Preview`}
            srcDoc={previewHtml}
            className="h-full min-h-[calc(100dvh-3.5rem)] w-full flex-1 border-0"
          />
        </section>
      </section>
    </section>
  );
}
