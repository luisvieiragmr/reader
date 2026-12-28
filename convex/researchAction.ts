"use node";

import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { env, internalAction } from "./_generated/server";
import {
  buildBriefExplainerPlatePrompt,
  buildBriefIntroPrompt,
  planBriefVisuals,
} from "../shared/brief-illustrations";
import {
  generateNanoBananaArtwork,
  NanoBananaError,
} from "../shared/magazine-art";
import type { EditorialGraphic } from "../shared/magazine-graphics";
import { MIN_SUPPORT } from "../shared/research-signals";

type StoredBriefExplainer =
  | {
      kind: "graphic";
      afterHeading: string;
      graphic: EditorialGraphic;
    }
  | {
      kind: "plate";
      afterHeading: string;
      title: string;
      caption: string;
      alt: string;
      storageId: Id<"_storage">;
    };

export const runForUser = internalAction({
  args: {
    userId: v.string(),
    from: v.number(),
    to: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const context = await ctx.runQuery(internal.research.prepareContext, args);
    if (context === null) {
      return null;
    }
    try {
      const hasEnoughSignals = context.signals.length >= MIN_SUPPORT;
      if (
        context.disabled ||
        (!hasEnoughSignals && !context.canRunTopicRadar)
      ) {
        await ctx.runMutation(internal.research.complete, {
          ...args,
          status: "skipped",
        });
        return null;
      }
      const openaiKey = env.OPENAI_API_KEY;
      if (!openaiKey) {
        throw new Error("OPENAI_API_KEY is missing.");
      }
      const exaKey = env.EXA_API_KEY;
      if (!exaKey) {
        throw new Error("EXA_API_KEY is missing.");
      }
      const { planBrief } = await import("../shared/research-infer");
      const planned = await planBrief({
        apiKey: openaiKey,
        now: args.to,
        signals: context.signals,
        recentSubjects: context.recentSubjects,
        recentRuns: context.recentRuns,
        manualTopics: context.topics,
        learnedTopics: context.learnedTopics,
        mutedTopics: context.mutedTopics,
      });
      if (!planned) {
        await ctx.runMutation(internal.research.complete, {
          ...args,
          status: "skipped",
        });
        return null;
      }
      const matchingSignals = context.signals.filter((signal) =>
        planned.supportIds.includes(signal.articleId),
      );
      const supportIds = matchingSignals.map((signal) => signal.articleId);
      const supportArticles = matchingSignals.map((signal) => ({
        title: signal.title,
        url: signal.url,
        ...(signal.source ? { source: signal.source } : {}),
        ...(signal.excerpt ? { excerpt: signal.excerpt } : {}),
      }));
      const combinedTopics = [
        ...context.topics,
        ...context.learnedTopics,
      ];
      const { writeResearchArticle } = await import("../shared/research-search");
      const article = await writeResearchArticle({
        apiKey: exaKey,
        subject: planned.subject,
        ...(planned.editorialAngle
          ? { editorialAngle: planned.editorialAngle }
          : {}),
        slot: planned.slot,
        format: planned.format,
        supportArticles,
        topics: combinedTopics,
        recentSubjects: context.recentSubjects,
      });
      const articleId = await ctx.runMutation(internal.research.complete, {
        ...args,
        status: "done",
        subject: planned.subject,
        domain: planned.domain,
        slot: planned.slot,
        format: planned.format,
        supportIds,
        article,
      });
      if (articleId) {
        await ctx.scheduler.runAfter(
          0,
          internal.researchAction.illustrateBrief,
          {
            userId: args.userId,
            articleId,
          },
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown error";
      console.error("Research brief failed", message);
      await ctx.runMutation(internal.research.fail, { ...args, error: message });
    }
    return null;
  },
});

export const illustrateBrief = internalAction({
  args: {
    userId: v.string(),
    articleId: v.id("articles"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const brief = await ctx.runQuery(
      internal.research.getBriefForIllustration,
      args,
    );
    if (!brief) {
      return null;
    }

    const plan = await planBriefVisuals({
      apiKey: env.OPENAI_API_KEY,
      title: brief.title,
      subject: brief.subject,
      format: brief.format,
      body: brief.bodyHtml,
    });

    const geminiKey = env.GEMINI_API_KEY;
    const preferredModel = env.GEMINI_IMAGE_MODEL;

    let introArtStorageId: Id<"_storage"> | undefined;
    let introReference: { base64: string; mimeType: string } | undefined;
    let quotaBlocked = false;

    if (geminiKey) {
      try {
        const introPrompt = buildBriefIntroPrompt({
          title: brief.title,
          visualBrief: plan.intro.visualBrief,
          accent: plan.accent,
        });
        const introArt = await generateNanoBananaArtwork({
          apiKey: geminiKey,
          prompt: introPrompt,
          preferredModel,
          aspectRatio: "16:9",
        });
        introArtStorageId = await ctx.storage.store(
          new Blob([new Uint8Array(introArt.bytes)], {
            type: introArt.mimeType,
          }),
        );
        introReference = {
          base64: introArt.base64,
          mimeType: introArt.mimeType,
        };
      } catch (error) {
        if (error instanceof NanoBananaError && error.isQuota) {
          quotaBlocked = true;
        }
        console.warn(
          `Brief intro illustration skipped for "${brief.title}":`,
          error instanceof Error ? error.message : error,
        );
      }
    }

    const storedVisuals: StoredBriefExplainer[] = [];
    for (const explainer of plan.explainers) {
      if (explainer.kind === "graphic") {
        storedVisuals.push(explainer);
        continue;
      }
      if (!geminiKey || quotaBlocked) {
        continue;
      }
      try {
        const platePrompt = buildBriefExplainerPlatePrompt({
          briefTitle: brief.title,
          plateTitle: explainer.title,
          visualBrief: explainer.visualBrief,
          accent: plan.accent,
          hasIntroReference: Boolean(introReference),
        });
        const plateArt = await generateNanoBananaArtwork({
          apiKey: geminiKey,
          prompt: platePrompt,
          preferredModel,
          referenceImage: introReference,
          aspectRatio: "16:9",
        });
        const storageId = await ctx.storage.store(
          new Blob([new Uint8Array(plateArt.bytes)], {
            type: plateArt.mimeType,
          }),
        );
        storedVisuals.push({
          kind: "plate",
          afterHeading: explainer.afterHeading,
          title: explainer.title,
          caption: explainer.caption,
          alt: explainer.alt,
          storageId,
        });
      } catch (error) {
        if (error instanceof NanoBananaError && error.isQuota) {
          quotaBlocked = true;
        }
        console.warn(
          `Brief explainer plate skipped for "${explainer.title}":`,
          error instanceof Error ? error.message : error,
        );
      }
    }

    if (introArtStorageId || storedVisuals.length > 0) {
      await ctx.runMutation(internal.research.saveBriefVisuals, {
        userId: args.userId,
        articleId: args.articleId,
        ...(introArtStorageId
          ? { introArtStorageId, introArtAlt: plan.intro.alt }
          : {}),
        briefAccent: plan.accent,
        ...(storedVisuals.length > 0 ? { briefVisuals: storedVisuals } : {}),
      });
    }

    return null;
  },
});
