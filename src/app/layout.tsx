import { ClerkProvider } from "@clerk/nextjs";
import { shadcn } from "@clerk/ui/themes";
import type { Metadata } from "next";
import { Suspense } from "react";
import { Figtree } from "next/font/google";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";
import { GeistSerifRegular } from "geist/font/serif/regular";
import { Providers } from "./providers";
import "./globals.css";

const figtree = Figtree({
  subsets: ["latin"],
  variable: "--font-figtree",
});

export const metadata: Metadata = {
  title: "Queue — Read later",
  description: "Save articles and read them in a quiet Matter-style reader.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`dark ${figtree.variable} ${figtree.className} ${GeistSans.variable} ${GeistSerifRegular.variable} ${GeistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-[#0c0c0c] font-sans text-[#f4f4f4]">
        <ClerkProvider appearance={{ theme: shadcn }}>
          <Suspense fallback={null}>
            <Providers>{children}</Providers>
          </Suspense>
        </ClerkProvider>
      </body>
    </html>
  );
}
