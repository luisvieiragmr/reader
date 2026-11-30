"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@astryxdesign/core/Button";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";
import { useReducedMotion } from "@/components/landing/use-reduced-motion";

const lines = [
  "that finds what matters.",
  "that learns what you read.",
  "open to your agents.",
  "without the noise.",
] as const;

export function LandingHero() {
  const reduced = useReducedMotion();
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (reduced) {
      return;
    }
    const id = window.setInterval(() => {
      setIndex((current) => (current + 1) % lines.length);
    }, 3400);
    return () => window.clearInterval(id);
  }, [reduced]);

  return (
    <VStack as="section" className="relative" aria-labelledby="landing-title">
      <VStack
        aria-hidden
        className="queue-glow pointer-events-none absolute inset-x-0 top-0 h-96"
      />
      <VStack
        gap={8}
        hAlign="center"
        className="landing-measure relative pb-6 pt-14 text-center md:pb-8 md:pt-20"
      >
        <VStack gap={4} hAlign="center">
          <Heading id="landing-title" level={1} className="landing-display">
            A quiet place to read
          </Heading>
          <Text
            as="p"
            key={lines[index]}
            className={`landing-serif text-2xl md:text-4xl ${reduced ? "" : "queue-line-in"}`}
          >
            {lines[index]}
          </Text>
          <Text as="p" className="landing-lede text-base leading-relaxed md:text-lg">
            Save articles, follow the sources you trust, and read them without
            the rest of the page. A brief appears when a subject takes hold.
            Your agents can save into the same queue.
          </Text>
        </VStack>
        <HStack gap={3} hAlign="center" vAlign="center" wrap="wrap">
          <Button
            as={Link}
            href="/sign-up"
            label="Start reading"
            variant="primary"
            size="lg"
          />
          <Button
            as={Link}
            href="/sign-in"
            label="Sign in"
            variant="ghost"
            size="lg"
          />
        </HStack>
      </VStack>
    </VStack>
  );
}
