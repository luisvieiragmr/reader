import { convertToModelMessages, type UIMessage } from "ai";
import { chatAgent } from "@/lib/chat-agent";
import {
  convexForRequest,
  errorResponse,
  HttpError,
  readJson,
} from "@/lib/convex-request";
import { readPreferences } from "@/lib/reader-server";

export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  try {
    if (!process.env.OPENAI_API_KEY) {
      throw new HttpError("OPENAI_API_KEY is missing.", 500);
    }
    const body = await readJson(request);
    if (!body || typeof body !== "object" || !("messages" in body)) {
      throw new HttpError("Invalid chat message.", 400);
    }
    const messages = body.messages;
    if (!Array.isArray(messages)) {
      throw new HttpError("Invalid chat message.", 400);
    }

    const convex = await convexForRequest(request);
    const preferences = await readPreferences(convex);
    const agent = chatAgent(convex, preferences);
    const result = await agent.stream({
      messages: await convertToModelMessages(messages as UIMessage[], {
        tools: agent.tools,
      }),
    });
    return result.toUIMessageStreamResponse();
  } catch (error) {
    return errorResponse(error, "Could not reply.");
  }
}
