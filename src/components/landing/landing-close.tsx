"use client";

import Link from "next/link";
import { Button } from "@astryxdesign/core/Button";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { Text } from "@astryxdesign/core/Text";

const moves = [
  {
    title: "Save",
    body: "Paste a URL, follow a site, or hand a conversation to your agent.",
  },
  {
    title: "Read",
    body: "Open it in a serif column, with the original one link away.",
  },
  {
    title: "Return",
    body: "Stay with a subject, and a brief shows up on Home.",
  },
];

const footerLinks = [
  { href: "#showcase", label: "Showcase" },
  { href: "#features", label: "Features" },
  { href: "#mcp", label: "MCP" },
  { href: "/sign-in", label: "Sign in" },
  { href: "/sign-up", label: "Create account" },
];

export function LandingClose() {
  return (
    <VStack
      as="section"
      aria-labelledby="close-heading"
      gap={10}
      className="landing-measure pb-16 pt-20 md:pb-24 md:pt-28"
    >
      <VStack gap={8}>
        <Heading level={2} className="sr-only">
          Save, read, return
        </Heading>
        <Grid columns={{ minWidth: 200, max: 3 }} gap={8} align="start">
          {moves.map((move) => (
            <VStack key={move.title} gap={3} className="border-t border-border pt-5">
              <Heading level={3} className="text-2xl font-semibold tracking-tight">
                {move.title}
              </Heading>
              <Text as="p" className="landing-lede text-base leading-relaxed">
                {move.body}
              </Text>
            </VStack>
          ))}
        </Grid>
      </VStack>

      <VStack gap={6} hAlign="start" className="pt-6">
        <Heading
          id="close-heading"
          level={2}
          className="text-balance text-3xl font-semibold tracking-tight md:text-5xl"
        >
          Start a quieter queue.
        </Heading>
        <Text as="p" className="landing-lede text-base md:text-lg">
          Private to your account. In the browser. Open to your agents.
        </Text>
        <HStack gap={3} vAlign="center" wrap="wrap">
          <Button
            as={Link}
            href="/sign-up"
            label="Get started"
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

export function LandingFooter() {
  return (
    <VStack as="footer" className="border-t border-border">
      <HStack
        gap={4}
        hAlign="between"
        vAlign="start"
        wrap="wrap"
        className="landing-measure py-8"
      >
        <VStack gap={1}>
          <Text weight="medium">Queue</Text>
          <Text type="supporting">A quiet place to read</Text>
        </VStack>
        <HStack as="ul" gap={4} wrap="wrap">
          {footerLinks.map((link) => (
            <li key={link.href}>
              <Link
                href={link.href}
                className="queue-focus rounded-sm text-sm text-muted-foreground hover:text-foreground"
              >
                {link.label}
              </Link>
            </li>
          ))}
        </HStack>
      </HStack>
    </VStack>
  );
}
