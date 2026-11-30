"use client";

import { useChat } from "@ai-sdk/react";
import {
  ChatComposer,
  ChatLayout,
  ChatMessage,
  ChatMessageBubble,
  ChatMessageList,
} from "@astryxdesign/core/Chat";
import { List, ListItem } from "@astryxdesign/core/List";
import { Markdown } from "@astryxdesign/core/Markdown";
import { Spinner } from "@astryxdesign/core/Spinner";
import { StackItem, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { DefaultChatTransport, type UIMessage } from "ai";
import { AppChrome } from "@/components/app-chrome";
import type { ReactNode } from "react";

const transport = new DefaultChatTransport({ api: "/api/chat" });
const firstQuestion = "What do you want to read about?";

type SearchHit = {
  id: string;
  title: string;
  author?: string;
  source?: string;
};

type ChatTools = {
  searchQueue: {
    input: { query: string };
    output: { matches: SearchHit[] } | { error: string };
  };
  savePreferences: {
    input: { topics: string[]; urls: string[]; enabled: boolean };
    output: { error: string } | { persisted: boolean };
  };
};

type ChatUiMessage = UIMessage<unknown, never, ChatTools>;

export function ChatView({
  onboarded,
  loadError = null,
}: {
  onboarded: boolean;
  loadError?: string | null;
}) {
  const { messages, sendMessage, status, stop, error } = useChat<ChatUiMessage>({
    transport,
  });
  const busy = status === "submitted" || status === "streaming";
  const showIntro = !onboarded && messages.length === 0;
  const waiting = busy && !assistantHasVisibleReply(messages.at(-1));
  const statusMessage = loadError ?? error?.message;

  return (
    <AppChrome>
        <VStack className="min-h-0 flex-1 pb-28" minHeight={0}>
        <StackItem className="flex h-full min-h-0 flex-col" size="fill">
          <ChatLayout
            className="min-h-0 flex-1"
            density="compact"
            composer={
              <ChatComposer
                placeholder={
                  onboarded
                    ? "Search the queue or update what you read"
                    : "Answer in a sentence"
                }
                onSubmit={(value) => {
                  const text = value.trim();
                  if (!text || busy || loadError) {
                    return;
                  }
                  void sendMessage({ text });
                }}
                onStop={() => {
                  void stop();
                }}
                isStopShown={busy}
                isDisabled={Boolean(loadError)}
                status={
                  statusMessage
                    ? { type: "error", message: statusMessage }
                    : undefined
                }
              />
            }
          >
            <ChatMessageList
              align="bottom"
              density="compact"
              isStreaming={status === "streaming"}
              emptyState={
                <Text>Search your queue, or tell me what to change.</Text>
              }
            >
              {showIntro ? (
                <ChatMessage sender="assistant">
                  <ChatMessageBubble>
                    <Text>{firstQuestion}</Text>
                  </ChatMessageBubble>
                </ChatMessage>
              ) : (
                messages.map((message) => (
                <ChatTurn
                  key={message.id}
                  message={message}
                  streaming={
                    status === "streaming" && message.id === messages.at(-1)?.id
                  }
                />
              ))
              )}
              {waiting ? <WaitingBubble /> : null}
            </ChatMessageList>
          </ChatLayout>
        </StackItem>
      </VStack>
    </AppChrome>
  );
}

function WaitingBubble() {
  return (
    <ChatMessage sender="assistant">
      <ChatMessageBubble>
        <Spinner size="sm" shade="inherit" aria-label="Waiting for a reply" />
      </ChatMessageBubble>
    </ChatMessage>
  );
}

function assistantHasVisibleReply(message: ChatUiMessage | undefined): boolean {
  if (!message || message.role !== "assistant") {
    return false;
  }
  return message.parts.some((part) => {
    if (part.type === "text") {
      return part.text.trim().length > 0;
    }
    return part.type === "tool-searchQueue";
  });
}

function ChatTurn({
  message,
  streaming,
}: {
  message: ChatUiMessage;
  streaming: boolean;
}) {
  const blocks = message.parts.flatMap((part, index) =>
    renderPart(message, part, index, streaming),
  );
  if (blocks.length === 0) {
    return null;
  }
  return (
    <ChatMessage sender={message.role === "user" ? "user" : "assistant"}>
      {blocks}
    </ChatMessage>
  );
}

function renderPart(
  message: ChatUiMessage,
  part: ChatUiMessage["parts"][number],
  index: number,
  streaming: boolean,
): ReactNode[] {
  if (part.type === "text") {
    if (!part.text.trim()) {
      return [];
    }
    return [
      <ChatMessageBubble key={`${message.id}-text-${index}`}>
        <Markdown
          headingLevelStart={3}
          isStreaming={streaming && index === message.parts.length - 1}
        >
          {part.text}
        </Markdown>
      </ChatMessageBubble>,
    ];
  }

  if (part.type !== "tool-searchQueue") {
    return [];
  }
  if (part.state !== "output-available") {
    return [
      <ChatMessageBubble key={`${message.id}-search-${index}`} variant="ghost">
        <Text>Searching the queue…</Text>
      </ChatMessageBubble>,
    ];
  }
  if ("error" in part.output || part.output.matches.length === 0) {
    return [];
  }
  return [
    <ChatMessageBubble
      key={`${message.id}-search-${index}`}
      variant="ghost"
      width="100%"
    >
      <List density="compact" hasDividers>
        {part.output.matches.map((hit) => (
          <ListItem
            key={hit.id}
            label={hit.title}
            description={
              [hit.author, hit.source].filter(Boolean).join(" · ") || undefined
            }
            href={`/read/${hit.id}`}
          />
        ))}
      </List>
    </ChatMessageBubble>,
  ];
}
