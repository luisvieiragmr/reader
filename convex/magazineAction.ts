"use node";

import Exa from "exa-js";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { env, internalAction } from "./_generated/server";
import {
  buildArticlePlatePrompt,
  buildCoverPrompt,
  generateNanoBananaArtwork,
  NanoBananaError,
  planPrintArtwork,
} from "../shared/magazine-art";
import {
  planMagazineIssue,
  slugifyPieceTitle,
  type MagazineCandidate,
} from "../shared/magazine-curation";
import {
  enrichIssueForPrint,
  type EditorialGraphic,
  type MagazinePrintRole,
} from "../shared/magazine-graphics";
import { getMagazineArtStyle } from "../shared/magazine-styles";
import {
  writeResearchArticle,
  type SiblingPieceContext,
} from "../shared/research-search";

function countWords(text: string): number {
  const plain = text.replace(/<[^>]+>/g, " ").trim();
  if (!plain) return 0;
  return plain.split(/\s+/).length;
}

function extractMarkdownHeadings(body: string): string[] {
  const matches = body.match(/^##\s+(.+)$/gm) ?? [];
  return matches
    .map((line) => line.replace(/^##\s+/, "").trim())
    .filter((heading) => heading.length > 0 && heading.toLowerCase() !== "sources")
    .slice(0, 6);
}

async function fetchFindBodyViaExa(
  exaKey: string,
  url: string,
  fallbackExcerpt?: string,
): Promise<{ body: string; author?: string }> {
  try {
    const exa = new Exa(exaKey);
    const res = await exa.getContents([url], { text: true });
    const item = res.results?.[0];
    if (item && typeof item.text === "string" && item.text.trim().length > 120) {
      return {
        body: item.text.trim(),
        author: typeof item.author === "string" && item.author.trim() ? item.author.trim() : undefined,
      };
    }
  } catch (error) {
    console.warn("Could not fetch find text via Exa:", url, error);
  }
  return {
    body: fallbackExcerpt || "Open the original article link above to read the full text.",
  };
}

export const generateIssue = internalAction({
  args: {
    issueId: v.id("magazineIssues"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const context = await ctx.runQuery(
      internal.magazine.prepareGenerationContext,
      { issueId: args.issueId },
    );
    if (!context) {
      return null;
    }

    const style = getMagazineArtStyle(context.artStyleSlug);

    try {
      const openaiKey = env.OPENAI_API_KEY;
      const exaKey = env.EXA_API_KEY;
      if (!openaiKey) {
        throw new Error("OPENAI_API_KEY is missing on the Convex deployment.");
      }

      // Build unified candidate list from saved articles, X bookmarks, briefs, and source finds.
      const candidates: MagazineCandidate[] = [];
      const articleByCandidateId = new Map<
        string,
        (typeof context.articles)[number]
      >();
      const findByCandidateId = new Map<
        string,
        (typeof context.finds)[number]
      >();

      for (const article of context.articles) {
        const origin = article.origin ?? "saved";
        const kind =
          origin === "bookmark"
            ? "bookmark"
            : origin === "brief"
              ? "brief"
              : origin === "found"
                ? "find"
                : "saved";
        const candidateId = `article:${article._id}`;
        articleByCandidateId.set(candidateId, article);
        candidates.push({
          id: candidateId,
          kind,
          title: article.title,
          url: article.url,
          author: article.author,
          source: article.source,
          excerpt: article.excerpt,
          wordCount: article.wordCount,
          createdAt: article.createdAt,
          readProgress: article.readProgress,
          articleId: article._id,
        });
      }

      const existingUrls = new Set(context.articles.map((a) => a.url));
      for (const find of context.finds) {
        if (existingUrls.has(find.url)) {
          continue;
        }
        const candidateId = `find:${find._id}`;
        findByCandidateId.set(candidateId, find);
        candidates.push({
          id: candidateId,
          kind: "find",
          title: find.title,
          url: find.url,
          source: find.host,
          excerpt: find.excerpt,
          createdAt: find.createdAt,
          articleId: find.articleId,
        });
      }

      // Stage 1: Editorial planning & visual metaphor art direction.
      const planned = await planMagazineIssue({
        apiKey: openaiKey,
        issueNumber: context.issueNumber,
        style,
        candidates,
        highlights: context.highlights,
        topics: context.topics,
        learnedTopics: context.learnedTopics,
        recentIssueTitles: context.recentIssueTitles,
        recentPieceTitles: context.recentPieceTitles,
      });

      const coverPrompt = buildCoverPrompt({
        style,
        themeTitle: planned.themeTitle,
        visualBrief: planned.coverVisualBrief,
      });

      await ctx.runMutation(internal.magazine.setIssueStatus, {
        issueId: args.issueId,
        status: "writing",
        title: planned.themeTitle,
        coverPrompt,
        coverAlt: planned.coverAlt,
        ...(planned.printLetter ? { printLetter: planned.printLetter } : {}),
      });

      // Stage 2: Write purpose-built commissioned essays & assemble curated pieces.
      type DraftPiece = {
        slug: string;
        kind:
          | "commissioned"
          | "saved"
          | "bookmark"
          | "brief"
          | "find"
          | "marginalia";
        articleId?: Id<"articles">;
        title: string;
        byline?: string;
        sourceLabel?: string;
        sourceUrl?: string;
        bodyHtml: string;
        wordCount: number;
        artPrompt?: string;
        artAlt?: string;
        printRole?: MagazinePrintRole;
        printDeck?: string;
        pullQuote?: string;
        graphic?: EditorialGraphic;
        highlights?: Array<{
          quote: string;
          note?: string;
          articleTitle: string;
          source?: string;
        }>;
      };

      const pieces: DraftPiece[] = [];
      const usedSlugs = new Set<string>();
      const nextSlug = (title: string, fallback: string) => {
        const base = slugifyPieceTitle(title, fallback);
        let slug = base;
        let suffix = 2;
        while (usedSlugs.has(slug)) {
          slug = `${base}-${suffix}`;
          suffix += 1;
        }
        usedSlugs.add(slug);
        return slug;
      };

      const combinedTopics = Array.from(
        new Set([...context.topics, ...context.learnedTopics]),
      );
      const recentSubjects = [
        ...context.recentPieceTitles,
        ...context.recentIssueTitles,
      ];
      const siblingPieces: SiblingPieceContext[] = planned.existingPieces
        .map((picked) => {
          const article = articleByCandidateId.get(picked.candidateId);
          if (article) {
            return { title: article.title };
          }
          const find = findByCandidateId.get(picked.candidateId);
          return find ? { title: find.title } : null;
        })
        .filter((entry): entry is SiblingPieceContext => entry !== null);

      // Lead with the first commissioned weekend essay.
      const writtenCommissioned: DraftPiece[] = [];
      for (const [idx, commission] of planned.commissionedPieces.entries()) {
        const supportArticles = commission.supportCandidateIds
          .map((id) => candidates.find((c) => c.id === id))
          .filter((c): c is MagazineCandidate => Boolean(c))
          .map((c) => ({
            title: c.title,
            url: c.url,
            ...(c.source ? { source: c.source } : {}),
            ...(c.excerpt ? { excerpt: c.excerpt } : {}),
          }));

        let body = "";
        let finalTitle = commission.title;
        if (exaKey) {
          try {
            const generated = await writeResearchArticle({
              apiKey: exaKey,
              mode: "magazine_essay",
              subject: commission.subject || commission.title,
              editorialAngle: commission.angle,
              format: commission.format,
              slot: idx === 0 ? "deepening" : "adjacent",
              supportArticles,
              siblingPieces,
              topics: combinedTopics,
              recentSubjects,
            });
            body = generated.body;
            if (generated.title.trim()) {
              finalTitle = generated.title.trim();
            }
          } catch (error) {
            console.warn("Commissioned Exa essay failed, skipping:", error);
          }
        }

        if (!body) {
          continue;
        }

        siblingPieces.push({
          title: finalTitle,
          angle: commission.angle,
          headings: extractMarkdownHeadings(body),
        });

        writtenCommissioned.push({
          slug: nextSlug(finalTitle, `essay-${idx + 1}`),
          kind: "commissioned",
          title: finalTitle,
          bodyHtml: body,
          wordCount: countWords(body),
          artPrompt: commission.visualBrief,
          artAlt: `${style.name} illustration for ${finalTitle}`,
          printRole: "feature",
          ...(commission.printDeck ? { printDeck: commission.printDeck } : {}),
        });
      }

      if (writtenCommissioned[0]) {
        pieces.push(writtenCommissioned[0]);
      }

      // Curated existing pieces (saved articles, X bookmarks, briefs, source finds).
      for (const [idx, picked] of planned.existingPieces.entries()) {
        const article = articleByCandidateId.get(picked.candidateId);
        if (article) {
          const origin = article.origin ?? "saved";
          const kind =
            origin === "bookmark"
              ? "bookmark"
              : origin === "brief"
                ? "brief"
                : origin === "found"
                  ? "find"
                  : "saved";
          const isSyntheticUrl = article.url.startsWith("urn:reader:");
          pieces.push({
            slug: nextSlug(article.title, `piece-${idx + 1}`),
            kind,
            articleId: article._id,
            title: article.title,
            byline: article.author,
            sourceLabel: article.source,
            sourceUrl: isSyntheticUrl ? undefined : article.url,
            bodyHtml: article.bodyHtml,
            wordCount: article.wordCount || countWords(article.bodyHtml),
            artPrompt: picked.visualBrief,
            artAlt: `${style.name} illustration for ${article.title}`,
            ...(picked.printRole ? { printRole: picked.printRole } : {}),
            ...(picked.printDeck ? { printDeck: picked.printDeck } : {}),
          });
          continue;
        }

        const find = findByCandidateId.get(picked.candidateId);
        if (find) {
          const fetched = exaKey
            ? await fetchFindBodyViaExa(exaKey, find.url, find.excerpt)
            : {
                body:
                  find.excerpt ||
                  "Open the original article link above to read the full text.",
              };
          pieces.push({
            slug: nextSlug(find.title, `find-${idx + 1}`),
            kind: "find",
            articleId: find.articleId,
            title: find.title,
            byline: fetched.author,
            sourceLabel: find.host,
            sourceUrl: find.url,
            bodyHtml: fetched.body,
            wordCount: countWords(fetched.body),
            artPrompt: picked.visualBrief,
            artAlt: `${style.name} illustration for ${find.title}`,
            ...(picked.printRole ? { printRole: picked.printRole } : {}),
            ...(picked.printDeck ? { printDeck: picked.printDeck } : {}),
          });
        }
      }

      // Place second commissioned essay near the back for narrative balance.
      if (writtenCommissioned[1]) {
        pieces.push(writtenCommissioned[1]);
      }

      // Optional Marginalia closing piece from the week's highlights.
      if (planned.includeMarginalia && context.highlights.length >= 2) {
        pieces.push({
          slug: nextSlug("Marginalia", "marginalia"),
          kind: "marginalia",
          title: "Marginalia",
          bodyHtml: "",
          wordCount: context.highlights.reduce(
            (sum, item) => sum + countWords(item.quote),
            0,
          ),
          printRole: "marginalia",
          highlights: context.highlights.slice(0, 6).map((item) => ({
            quote: item.quote,
            articleTitle: item.articleTitle,
            ...(item.source ? { source: item.source } : {}),
          })),
        });
      }

      // Stage 2b: Shared dual-curation enrichment (print roles, decks, verbatim pull quotes, vector editorial graphics, & open questions).
      const enrichment = await enrichIssueForPrint({
        apiKey: openaiKey,
        issueTitle: planned.themeTitle,
        pieces,
      });
      const enrichedBySlug = new Map(
        enrichment.pieces.map((item) => [item.slug, item]),
      );
      const finalPieces = pieces.map((piece) => {
        const extra = enrichedBySlug.get(piece.slug);
        if (!extra) {
          return piece;
        }
        return {
          ...piece,
          printRole: extra.printRole,
          ...(extra.printDeck ? { printDeck: extra.printDeck } : {}),
          ...(extra.pullQuote ? { pullQuote: extra.pullQuote } : {}),
          ...(extra.graphic ? { graphic: extra.graphic } : {}),
        };
      });
      const openQuestions =
        enrichment.openQuestions.length > 0
          ? enrichment.openQuestions
          : planned.openQuestions;

      await ctx.runMutation(internal.magazine.savePieces, {
        issueId: args.issueId,
        userId: context.userId,
        pieces: finalPieces.map((piece, index) => ({
          position: index,
          ...piece,
        })),
      });

      await ctx.runMutation(internal.magazine.setIssueStatus, {
        issueId: args.issueId,
        status: "illustrating",
        ...(openQuestions && openQuestions.length > 0 ? { openQuestions } : {}),
        printStatus: "ready",
        printPreparedAt: Date.now(),
      });

      // Stage 3: Schedule Nano Banana cover-first illustration pass.
      await ctx.scheduler.runAfter(0, internal.magazineAction.illustrateIssue, {
        issueId: args.issueId,
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Could not generate issue.";
      console.error("Magazine issue generation failed:", message);
      await ctx.runMutation(internal.magazine.setIssueStatus, {
        issueId: args.issueId,
        status: "failed",
        error: message,
      });
    }

    return null;
  },
});

export const illustrateIssue = internalAction({
  args: {
    issueId: v.id("magazineIssues"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const issue = await ctx.runQuery(
      internal.magazine.getIssueForIllustration,
      { issueId: args.issueId },
    );
    if (!issue) {
      return null;
    }

    const geminiKey = env.GEMINI_API_KEY;
    const preferredModel = env.GEMINI_IMAGE_MODEL;
    if (!geminiKey) {
      await ctx.runMutation(internal.magazine.setIssueStatus, {
        issueId: args.issueId,
        status: "ready",
        artError:
          "GEMINI_API_KEY is not configured on the Convex deployment.",
      });
      return null;
    }

    const style = getMagazineArtStyle(issue.artStyleSlug);
    let coverReference: { base64: string; mimeType: string } | undefined;
    let artError: string | undefined;

    // 1. Generate the Issue Cover first so all article plates can reference its exact aesthetic.
    try {
      const coverPrompt =
        issue.coverPrompt ||
        buildCoverPrompt({
          style,
          themeTitle: issue.title,
          visualBrief: `Minimalist iconic ${style.name} composition symbolizing "${issue.title}".`,
        });

      const coverArt = await generateNanoBananaArtwork({
        apiKey: geminiKey,
        prompt: coverPrompt,
        preferredModel,
        printQuality: true,
      });

      const coverBlob = new Blob([new Uint8Array(coverArt.bytes)], {
        type: coverArt.mimeType,
      });
      const coverStorageId = await ctx.storage.store(coverBlob);
      await ctx.runMutation(internal.magazine.saveCoverStorage, {
        issueId: args.issueId,
        storageId: coverStorageId,
      });

      coverReference = {
        base64: coverArt.base64,
        mimeType: coverArt.mimeType,
      };
    } catch (error) {
      if (error instanceof NanoBananaError && error.isQuota) {
        artError =
          "Nano Banana quota is currently 0 on this Google AI Studio key (Free Tier). Enable billing on your Google AI Studio project, then click Regenerate artwork.";
      } else {
        artError =
          error instanceof Error
            ? error.message
            : "Cover illustration failed.";
      }
      console.error("Magazine cover illustration failed:", artError);
    }

    // 2. If the cover succeeded (not quota-blocked), illustrate every print feature piece referencing the cover.
    if (!artError) {
      for (const { piece, aspectRatio } of planPrintArtwork(issue.pieces)) {
        try {
          const platePrompt = buildArticlePlatePrompt({
            style,
            articleTitle: piece.title,
            visualBrief:
              piece.artPrompt ||
              `Abstract ${style.name} editorial metaphor for "${piece.title}".`,
            aspectRatio,
            hasCoverReference: Boolean(coverReference),
          });
          const plate = await generateNanoBananaArtwork({
            apiKey: geminiKey,
            aspectRatio,
            prompt: platePrompt,
            preferredModel,
            referenceImage: coverReference,
            printQuality: true,
          });
          const plateBlob = new Blob([new Uint8Array(plate.bytes)], {
            type: plate.mimeType,
          });
          const storageId = await ctx.storage.store(plateBlob);
          await ctx.runMutation(internal.magazine.savePieceArtStorage, {
            pieceId: piece._id,
            storageId,
          });
        } catch (error) {
          const msg =
            error instanceof Error ? error.message : "Article plate failed.";
          console.warn(
            `Article plate failed for "${piece.title}":`,
            msg,
          );
          if (error instanceof NanoBananaError && error.isQuota) {
            artError =
              "Nano Banana hit a rate/quota limit while illustrating articles. You can retry with Regenerate artwork.";
            break;
          }
        }
      }
    }

    await ctx.runMutation(internal.magazine.setIssueStatus, {
      issueId: args.issueId,
      status: "ready",
      ...(artError ? { artError } : {}),
    });
    return null;
  },
});

/**
 * Manually prepares (or refreshes) an existing issue's Print Edition:
 * - Curates print roles, standfirsts, verbatim pull quotes, vector editorial graphics, and open questions
 * - Generates a wide lead and portrait plates for print features still missing artwork
 */
export const preparePrintEdition = internalAction({
  args: {
    issueId: v.id("magazineIssues"),
    forceRegenerateGraphics: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const issue = await ctx.runQuery(
      internal.magazine.getIssueForPrintPrep,
      { issueId: args.issueId },
    );
    if (!issue) {
      return null;
    }

    const style = getMagazineArtStyle(issue.artStyleSlug);
    const openaiKey = env.OPENAI_API_KEY;
    const geminiKey = env.GEMINI_API_KEY;
    const preferredModel = env.GEMINI_IMAGE_MODEL;

    try {
      const needsEnrichment =
        args.forceRegenerateGraphics ||
        !issue.openQuestions?.length ||
        issue.pieces.some(
          (p) =>
            p.kind !== "marginalia" &&
            (!p.printRole || !p.printDeck || !p.pullQuote),
        );

      let enrichedPiecesBySlug = new Map<
        string,
        {
          printRole: MagazinePrintRole;
          printDeck?: string;
          pullQuote?: string;
          graphic?: EditorialGraphic;
        }
      >();
      let openQuestions = issue.openQuestions;

      if (needsEnrichment) {
        const enrichment = await enrichIssueForPrint({
          apiKey: openaiKey,
          issueTitle: issue.title,
          pieces: issue.pieces,
        });
        enrichedPiecesBySlug = new Map(
          enrichment.pieces.map((item) => [item.slug, item]),
        );
        openQuestions = enrichment.openQuestions;

        const piecePatches = issue.pieces
          .map((piece) => {
            const enriched = enrichedPiecesBySlug.get(piece.slug);
            if (!enriched) {
              return null;
            }
            // Preserve user-customized printRole unless missing or explicitly forced.
            const printRole =
              !args.forceRegenerateGraphics && piece.printRole
                ? piece.printRole
                : enriched.printRole;
            const graphic =
              !args.forceRegenerateGraphics && piece.graphic
                ? piece.graphic
                : enriched.graphic;
            return {
              pieceId: piece._id,
              printRole,
              printDeck:
                (!args.forceRegenerateGraphics && piece.printDeck) ||
                enriched.printDeck,
              pullQuote:
                (!args.forceRegenerateGraphics && piece.pullQuote) ||
                enriched.pullQuote,
              ...(graphic ? { graphic } : {}),
            };
          })
          .filter((item): item is NonNullable<typeof item> => item !== null);

        await ctx.runMutation(internal.magazine.savePrintEnrichment, {
          issueId: args.issueId,
          openQuestions,
          printStatus: "preparing",
          pieces: piecePatches,
        });
      }

      // Generate missing high-res plates for any print feature piece without artwork.
      let printError: string | undefined;
      if (geminiKey) {
        let coverReference: { base64: string; mimeType: string } | undefined;
        if (issue.coverStorageId) {
          const existingCover = await ctx.storage.get(issue.coverStorageId);
          if (existingCover) {
            const bytes = new Uint8Array(await existingCover.arrayBuffer());
            coverReference = {
              base64: Buffer.from(bytes).toString("base64"),
              mimeType: existingCover.type || "image/png",
            };
          }
        } else {
          try {
            const coverPrompt =
              issue.coverPrompt ||
              buildCoverPrompt({
                style,
                themeTitle: issue.title,
                visualBrief: `Minimalist iconic ${style.name} composition symbolizing "${issue.title}".`,
              });
            const coverArt = await generateNanoBananaArtwork({
              apiKey: geminiKey,
              prompt: coverPrompt,
              preferredModel,
              printQuality: true,
            });
            const coverStorageId = await ctx.storage.store(
              new Blob([new Uint8Array(coverArt.bytes)], {
                type: coverArt.mimeType,
              }),
            );
            await ctx.runMutation(internal.magazine.saveCoverStorage, {
              issueId: args.issueId,
              storageId: coverStorageId,
            });
            coverReference = {
              base64: coverArt.base64,
              mimeType: coverArt.mimeType,
            };
          } catch (error) {
            printError =
              error instanceof Error
                ? error.message
                : "Could not generate print cover artwork.";
          }
        }

        if (!printError) {
          const piecesWithRoles = issue.pieces.map((piece) => ({
            ...piece,
            printRole:
              enrichedPiecesBySlug.get(piece.slug)?.printRole ?? piece.printRole,
          }));
          for (const { piece, aspectRatio } of planPrintArtwork(piecesWithRoles)) {
            if (piece.artStorageId) continue;
            try {
              const platePrompt = buildArticlePlatePrompt({
                style,
                articleTitle: piece.title,
                visualBrief:
                  piece.artPrompt ||
                  `Abstract ${style.name} editorial metaphor for "${piece.title}".`,
                aspectRatio,
                hasCoverReference: Boolean(coverReference),
              });
              const plate = await generateNanoBananaArtwork({
                apiKey: geminiKey,
                aspectRatio,
                prompt: platePrompt,
                preferredModel,
                referenceImage: coverReference,
                printQuality: true,
              });
              const storageId = await ctx.storage.store(
                new Blob([new Uint8Array(plate.bytes)], {
                  type: plate.mimeType,
                }),
              );
              await ctx.runMutation(internal.magazine.savePieceArtStorage, {
                pieceId: piece._id,
                storageId,
              });
            } catch (error) {
              if (error instanceof NanoBananaError && error.isQuota) {
                printError =
                  "Nano Banana hit a rate/quota limit while illustrating additional feature plates.";
                break;
              }
              console.warn(
                `Print plate generation skipped for "${piece.title}":`,
                error,
              );
            }
          }
        }
      }

      await ctx.runMutation(internal.magazine.savePrintEnrichment, {
        issueId: args.issueId,
        openQuestions,
        printStatus: "ready",
        printPreparedAt: Date.now(),
        ...(printError ? { printError } : {}),
        pieces: [],
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Could not prepare Print Edition.";
      console.error("Magazine print preparation failed:", message);
      await ctx.runMutation(internal.magazine.savePrintEnrichment, {
        issueId: args.issueId,
        printStatus: "failed",
        printError: message,
        pieces: [],
      });
    }
    return null;
  },
});
