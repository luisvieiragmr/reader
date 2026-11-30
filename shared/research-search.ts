import Exa from "exa-js";
import { articleFromResearch, type ResearchArticle } from "./research-article";

const SYSTEM_PROMPT =
  "Write for one reader who has been reading around this subject. Use only the retrieved pages. Cite every concrete claim with a markdown link like [Publisher](https://…). Leave out claims you cannot verify. English, three to six short sections, no preamble.";

export async function writeResearchArticle(args: {
  apiKey: string;
  subject: string;
}): Promise<ResearchArticle> {
  const exa = new Exa(args.apiKey);
  const result = await exa.search(args.subject, {
    type: "deep",
    objective: `Gather recent, well-sourced reporting to write one article on "${args.subject}".`,
    systemPrompt: SYSTEM_PROMPT,
    outputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Article headline" },
        sections: {
          type: "array",
          items: {
            type: "object",
            properties: {
              heading: { type: "string" },
              text: { type: "string", description: "Section prose in markdown" },
            },
            required: ["heading", "text"],
          },
        },
      },
      required: ["title", "sections"],
    },
    contents: { highlights: true },
    timeout: 300_000,
  });
  const citations = (result.output?.grounding ?? []).flatMap((entry) =>
    entry.citations.map((citation) => ({
      url: citation.url,
      title: citation.title,
    })),
  );
  const article = articleFromResearch({
    content: result.output?.content,
    citations,
  });
  if (!article) {
    throw new Error("Research returned no sourced article.");
  }
  return article;
}
