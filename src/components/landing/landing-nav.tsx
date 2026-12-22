"use client";

import Link from "next/link";
import { Button } from "@astryxdesign/core/Button";
import { HStack, VStack } from "@astryxdesign/core/Stack";
import { RheiumOrb } from "@/components/rheium-orb";

const sections = [
  { href: "#showcase", label: "Showcase" },
  { href: "#features", label: "Features" },
  { href: "#mcp", label: "MCP" },
];

export function LandingNav() {
  return (
    <VStack
      as="header"
      className="sticky top-0 z-20 border-b border-border bg-background"
    >
      <HStack as="nav" aria-label="Primary" className="landing-nav landing-measure py-3">
        <Link
          href="#content"
          className="landing-nav-brand queue-focus inline-flex items-center gap-2 rounded-sm text-lg font-semibold tracking-tight text-foreground"
        >
          <RheiumOrb size={24} />
          Queue
        </Link>
        <HStack as="ul" aria-label="Sections" gap={4} vAlign="center" className="landing-nav-links">
          {sections.map((section) => (
            <li key={section.href}>
              <Link
                href={section.href}
                className="queue-focus rounded-sm text-sm text-muted-foreground hover:text-foreground"
              >
                {section.label}
              </Link>
            </li>
          ))}
        </HStack>
        <HStack gap={2} vAlign="center" className="landing-nav-actions">
          <Link
            href="/sign-in"
            className="queue-focus rounded-sm px-2 py-1 text-sm text-muted-foreground hover:text-foreground"
          >
            Sign in
          </Link>
          <Button
            as={Link}
            href="/sign-up"
            label="Get started"
            variant="secondary"
            size="sm"
          />
        </HStack>
      </HStack>
    </VStack>
  );
}
