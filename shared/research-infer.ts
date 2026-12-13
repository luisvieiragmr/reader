import { createOpenAI } from "@ai-sdk/openai";
import { generateText, Output } from "ai";
import { z } from "zod";
import {
  parseSubject,
  SUBJECT_SYSTEM,
  subjectPrompt,
  type InferredSubject,
  type SubjectSignal,
} from "./research-subject";

const answerSchema = z.object({
  subject: z.string().nullable(),
  support: z.array(z.number().int()),
});

export type InferSubjectArgs = {
  apiKey: string;
  signals: SubjectSignal[];
  recentSubjects?: string[];
  topics?: string[];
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
