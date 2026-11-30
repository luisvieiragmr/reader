import Exa from "exa-js";
import { articleFromResearch, type ResearchArticle } from "./research-article";

const SYSTEM_PROMPT = `Write one in-depth article that explores this subject for a reader who has already been reading around it.

Use only the retrieved pages. Cite every concrete claim, figure, and quotation with a markdown link like [Publisher](https://…). Leave out claims you cannot verify. State each claim once.

English. No preamble.

Five to eight sections, each several paragraphs of prose under a specific heading. Move through the subject: what it is and why it matters now, what has changed, where sources disagree, the evidence (figures, cases, mechanisms), and what is still unresolved. Prefer primary reporting and distinct viewpoints over repeated coverage of the same fact.`;

export async function writeResearchArticle(args: {
  apiKey: string;
  subject: string;
}): Promise<ResearchArticle> {
  const exa = new Exa(args.apiKey);
  const result = await exa.search(args.subject, {
    type: "deep",
    objective: `Gather recent primary reporting, data, and disagreeing viewpoints sufficient for one in-depth exploration of "${args.subject}": what it is, what changed, where sources conflict, and what remains unresolved.`,
    systemPrompt: SYSTEM_PROMPT,
    outputSchema: {
      type: "object",
      properties: {
        title: {
          type: "string",
          description:
            "Specific headline for this exploration. Do not repeat the search query.",
        },
        sections: {
          type: "array",
          description:
            "Five to eight sections that explore the subject in the order given in the system prompt.",
          items: {
            type: "object",
            properties: {
              heading: {
                type: "string",
                description:
                  "Specific section title, not a generic label such as Overview.",
              },
              text: {
                type: "string",
                description:
                  "Several paragraphs of markdown prose. Cite every concrete claim with a markdown link. No bullet lists.",
              },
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
