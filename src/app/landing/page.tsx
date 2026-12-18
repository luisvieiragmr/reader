import type { Metadata } from "next";
import { LandingPage } from "@/components/landing/landing-page";

export const metadata: Metadata = {
  title: "Queue — A quiet place to read",
  description:
    "Save articles, follow sources you trust, and read them in a quiet editorial view. Research briefs and an OAuth MCP server for your agents.",
  openGraph: {
    title: "Queue — A quiet place to read",
    description:
      "Save articles, follow sources you trust, and read them in a quiet editorial view. Research briefs and an OAuth MCP server for your agents.",
  },
};

export default function LandingRoute() {
  return <LandingPage />;
}
