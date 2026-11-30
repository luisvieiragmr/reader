import { Heading } from "@astryxdesign/core/Heading";
import { VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";

const tools = [
  {
    name: "save_article",
    detail: "Pass a public link. Queue extracts the article and files it under your account.",
  },
  {
    name: "save_text_article",
    detail: "Turn a conversation into an article when there is no URL to fetch.",
  },
  {
    name: "list_articles",
    detail: "Read the recent queue back into the chat.",
  },
];

export function AgentSection() {
  return (
    <VStack
      as="section"
      id="mcp"
      aria-labelledby="mcp-heading"
      gap={8}
      className="landing-measure scroll-mt-24 pb-8 pt-20 md:pt-28"
    >
      <VStack gap={3} className="max-w-2xl">
        <Heading
          id="mcp-heading"
          level={2}
          className="text-balance text-3xl font-semibold tracking-tight md:text-5xl"
        >
          Open to your agents.
        </Heading>
        <Text as="p" className="landing-lede text-base leading-relaxed md:text-lg">
          ChatGPT, Claude, and Cursor connect over OAuth to the same queue you
          read. There is no API key to copy.
        </Text>
      </VStack>

      <VStack gap={2} className="rounded-xl border border-border bg-card px-6 py-8 md:px-10 md:py-10">
        <Text className="font-mono text-sm text-muted-foreground">/api/mcp</Text>
        <pre className="overflow-x-auto font-mono text-sm leading-7 text-foreground md:text-base">
          {`save_text_article
  title   Attention is a room
  source  Conversation

Saved “Attention is a room”`}
        </pre>
      </VStack>

      <VStack as="ul" gap={0} className="border-t border-border">
        {tools.map((tool) => (
          <VStack
            as="li"
            key={tool.name}
            gap={1}
            className="border-b border-border py-5"
          >
            <Text className="font-mono text-sm text-foreground">{tool.name}</Text>
            <Text className="landing-lede max-w-2xl text-base">{tool.detail}</Text>
          </VStack>
        ))}
      </VStack>
    </VStack>
  );
}
