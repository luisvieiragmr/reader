"use client";

import { Theme } from "@astryxdesign/core/theme";
import { VStack } from "@astryxdesign/core/Stack";
import { AgentSection } from "@/components/landing/agent-section";
import { FeatureField } from "@/components/landing/feature-field";
import { LandingClose, LandingFooter } from "@/components/landing/landing-close";
import { LandingHero } from "@/components/landing/landing-hero";
import { LandingNav } from "@/components/landing/landing-nav";
import { ProductShowcase } from "@/components/landing/product-showcase";
import { queueTheme } from "@/themes/queue/queue";

export function LandingPage() {
  return (
    <Theme theme={queueTheme} mode="dark">
      <VStack
        data-queue-theme="dark"
        className="dark landing-root relative min-h-dvh bg-background text-foreground"
      >
        <a
          href="#content"
          className="queue-focus sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-30 focus:bg-background focus:px-3 focus:py-2"
        >
          Skip to content
        </a>
        <LandingNav />
        <VStack as="main" id="content" gap={0}>
          <LandingHero />
          <ProductShowcase />
          <FeatureField />
          <AgentSection />
          <LandingClose />
        </VStack>
        <LandingFooter />
      </VStack>
    </Theme>
  );
}
