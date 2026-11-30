"use client";

import { useState, type KeyboardEvent } from "react";
import Image from "next/image";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { cn } from "cn";
import brief from "../../../public/landing/brief.png";
import chat from "../../../public/landing/chat.png";
import home from "../../../public/landing/home.png";
import mcp from "../../../public/landing/mcp.png";
import reader from "../../../public/landing/reader.png";
import saved from "../../../public/landing/saved.png";

const shots = [
  {
    id: "home",
    label: "Home",
    src: home,
    alt: "Queue home with highlight cards, a research brief, and new articles.",
    caption: "Highlights from your sources, new articles, and the latest brief.",
  },
  {
    id: "reader",
    label: "Reader",
    src: reader,
    alt: "An article in Queue’s serif reader, with the source, date, and a link to the original.",
    caption: "The page, reduced to the piece you saved.",
  },
  {
    id: "brief",
    label: "Briefs",
    src: brief,
    alt: "A research brief in the reader, written from recent reading.",
    caption: "When a subject keeps showing up in what you read, Queue writes a brief.",
  },
  {
    id: "chat",
    label: "Search",
    src: chat,
    alt: "Search in Queue returning two saved articles about a room.",
    caption: "Search the queue, or change what it looks for, in a sentence.",
  },
  {
    id: "saved",
    label: "Saved",
    src: saved,
    alt: "Saved articles grouped under Today and Yesterday.",
    caption: "Everything you kept, grouped by when you saved it.",
  },
  {
    id: "mcp",
    label: "MCP",
    src: mcp,
    alt: "An MCP save_text_article call filing a conversation into the queue.",
    caption: "Your agent can save a URL, save a conversation, or list the queue.",
  },
] as const;

export function ProductShowcase() {
  const [active, setActive] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const shot = shots[active];

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = shots.length - 1;
    let next = index;
    if (event.key === "ArrowRight") {
      next = index === last ? 0 : index + 1;
    } else if (event.key === "ArrowLeft") {
      next = index === 0 ? last : index - 1;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = last;
    } else {
      return;
    }
    event.preventDefault();
    setActive(next);
    document.getElementById(`showcase-tab-${shots[next].id}`)?.focus();
  }

  return (
    <VStack
      as="section"
      id="showcase"
      aria-labelledby="showcase-heading"
      gap={5}
      className="landing-measure scroll-mt-24 pb-16 md:pb-24"
    >
      <Heading id="showcase-heading" level={2} className="sr-only">
        Product
      </Heading>
      <HStack
        as="ul"
        role="tablist"
        aria-label="Product surfaces"
        gap={4}
        hAlign="center"
        vAlign="end"
        wrap="wrap"
        className="order-2"
      >
        {shots.map((item, index) => {
          const selected = index === active;
          return (
            <li key={item.id}>
              <button
                id={`showcase-tab-${item.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls="showcase-panel"
                tabIndex={selected ? 0 : -1}
                className={cn(
                  "queue-focus border-b pb-1 text-sm md:text-base",
                  selected
                    ? "border-foreground font-medium text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
                onClick={() => setActive(index)}
                onKeyDown={(event) => onKeyDown(event, index)}
              >
                {item.label}
              </button>
            </li>
          );
        })}
      </HStack>
      <VStack
        id="showcase-panel"
        role="tabpanel"
        aria-labelledby={`showcase-tab-${shot.id}`}
        className="landing-shot relative order-1 overflow-hidden rounded-xl border border-border bg-card"
      >
        {failed === shot.id ? (
          <VStack hAlign="center" vAlign="center" className="absolute inset-0 px-6">
            <Text color="secondary">{shot.caption}</Text>
          </VStack>
        ) : (
          shots.map((item, index) => (
            <Image
              key={item.id}
              src={item.src}
              alt={index === active ? item.alt : ""}
              fill
              sizes="(min-width: 72rem) 72rem, 100vw"
              quality={90}
              priority={index === 0}
              aria-hidden={index !== active}
              className={cn(
                "landing-shot-fade object-cover object-top",
                index === active ? "opacity-100" : "pointer-events-none opacity-0",
              )}
              onError={() => setFailed(item.id)}
            />
          ))
        )}
      </VStack>
      <Text
        as="p"
        id="showcase-caption"
        className="landing-lede order-3 mx-auto text-center text-base md:text-lg"
      >
        {shot.caption}
      </Text>
    </VStack>
  );
}
