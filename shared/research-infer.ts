import { createOpenAI } from "@ai-sdk/openai";
import { generateText, Output } from "ai";
import { z } from "zod";
import {
  BRIEF_PLANNER_SYSTEM,
  choosePreferredSlots,
  parseSubject,
  selectPlannedBrief,
  SUBJECT_SYSTEM,
  subjectPrompt,
  type InferredSubject,
  type PlannedBrief,
  type RecentBriefRun,
  type SubjectSignal,
} from "./research-subject";

const answerSchema = z.object({
  subject: z.string().nullable(),
  support: z.array(z.number().int()),
});

const briefSlotSchema = z.enum([
  "deepening",
  "topic_radar",
  "cross_pollination",
  "adjacent",
]);

const briefFormatSchema = z.enum([
  "deep_dive",
  "debate_map",
  "state_of_play",
  "field_note",
]);

const intentTypeSchema = z.enum([
  "enduring_curiosity",
  "developing_story",
  "ephemeral_task",
]);

const planSchema = z.object({
  candidates: z.array(
    z.object({
      subject: z.string(),
      domain: z.string(),
      editorialAngle: z
        .string()
        .min(12)
        .max(320)
        .describe(
          "1 to 2 concrete sentences naming the specific puzzle, mechanism, or tension to investigate without referring to the reader or their reading history.",
        ),
      intentType: intentTypeSchema,
      slot: briefSlotSchema,
      support: z.array(z.number().int()),
      recommendedFormat: briefFormatSchema,
    }),
  ),
});

export type InferSubjectArgs = {
  apiKey: string;
  signals: SubjectSignal[];
  recentSubjects?: string[];
  topics?: string[];
};

export type PlanBriefArgs = {
  apiKey: string;
  now?: number;
  signals: SubjectSignal[];
  recentSubjects?: string[];
  recentRuns?: RecentBriefRun[];
  manualTopics?: string[];
  learnedTopics?: string[];
  mutedTopics?: string[];
};

export async function inferSubject(
  args: InferSubjectArgs,
): Promise<InferredSubject | null> {
  const openai = createOpenAI({ apiKey: args.apiKey });
  const result = await generateText({
    model: openai("gpt-5.4-mini"),
    system: SUBJECT_SYSTEM,
    prompt: subjectPrompt(args.signals, {
      recentSubjects: args.recentSubjects,
      topics: args.topics,
    }),
    output: Output.object({ schema: answerSchema }),
  });
  return parseSubject(result.output, args.signals, {
    recentSubjects: args.recentSubjects,
  });
}

export async function planBrief(
  args: PlanBriefArgs,
): Promise<PlannedBrief | null> {
  const now = args.now ?? Date.now();
  const manualTopics = args.manualTopics ?? [];
  const learnedTopics = args.learnedTopics ?? [];
  const preferredSlots = choosePreferredSlots({
    signalCount: args.signals.length,
    topicCount: manualTopics.length + learnedTopics.length,
    recentRuns: args.recentRuns,
  });
  if (preferredSlots.length === 0) {
    return null;
  }

  const openai = createOpenAI({ apiKey: args.apiKey });
  const result = await generateText({
    model: openai("gpt-5.4-mini"),
    system: BRIEF_PLANNER_SYSTEM,
    prompt: subjectPrompt(args.signals, {
      recentSubjects: args.recentSubjects,
      recentRuns: args.recentRuns,
      topics: manualTopics,
      learnedTopics,
      mutedTopics: args.mutedTopics,
      preferredSlots,
    }),
    output: Output.object({ schema: planSchema }),
  });

  return selectPlannedBrief(result.output, {
    now,
    signals: args.signals,
    recentRuns: args.recentRuns,
    recentSubjects: args.recentSubjects,
    manualTopics,
    learnedTopics,
    mutedTopics: args.mutedTopics,
    preferredSlots,
  });
}
