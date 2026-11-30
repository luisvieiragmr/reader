import { ClerkProvider } from "@clerk/nextjs";
import { shadcn } from "@clerk/ui/themes";
import type { Metadata } from "next";
import { Suspense } from "react";
import { Figtree, Source_Serif_4 } from "next/font/google";
import { GeistMono } from "geist/font/mono";
import { APPEARANCE_INIT_SCRIPT } from "@/lib/appearance-config";
import { Providers } from "./providers";
import "./globals.css";

const figtree = Figtree({
  subsets: ["latin"],
  variable: "--font-figtree",
});

const sourceSerif = Source_Serif_4({
  subsets: ["latin"],
  style: ["normal", "italic"],
  variable: "--font-source-serif",
});

export const metadata: Metadata = {
  title: "Queue — Read later",
  description: "Save articles and read them in a quiet editorial reader.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      data-queue-theme="paper"
      data-theme="light"
      data-astryx-theme="queue-paper"
      data-reader-font="serif"
      data-reader-measure="narrow"
      data-reader-align="left"
      suppressHydrationWarning
      className={`${figtree.variable} ${figtree.className} ${sourceSerif.variable} ${GeistMono.variable} h-full antialiased`}
    >
      <head>
        <script
          dangerouslySetInnerHTML={{ __html: APPEARANCE_INIT_SCRIPT }}
        />
      </head>
      <body className="flex min-h-full flex-col bg-background font-sans text-foreground">
        <ClerkProvider appearance={{ theme: shadcn }}>
          <Suspense fallback={null}>
            <Providers>{children}</Providers>
          </Suspense>
        </ClerkProvider>
      </body>
    </html>
  );
}
