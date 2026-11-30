"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { LinkProvider } from "@astryxdesign/core/Link";
import { VStack } from "@astryxdesign/core/Stack";
import { Theme } from "@astryxdesign/core/theme";
import { AppearanceProvider, useAppearance } from "@/lib/appearance";
import { queuePaperTheme } from "@/themes/queue/queue-paper";
import { queueTheme } from "@/themes/queue/queue";
import { ConvexClientProvider } from "./ConvexClientProvider";

function ThemedRoot({ children }: { children: ReactNode }) {
  const { theme } = useAppearance();
  const astryxTheme = theme === "paper" ? queuePaperTheme : queueTheme;
  const astryxMode = theme === "dark" ? "dark" : "light";

  return (
    <Theme theme={astryxTheme} mode={astryxMode}>
      <LinkProvider component={Link}>
        <VStack className="min-h-dvh bg-body text-primary">{children}</VStack>
      </LinkProvider>
    </Theme>
  );
}

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ConvexClientProvider>
      <AppearanceProvider>
        <ThemedRoot>{children}</ThemedRoot>
      </AppearanceProvider>
    </ConvexClientProvider>
  );
}
