import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MagazineReader } from "@/components/magazine-reader";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ issue: string }>;
}): Promise<Metadata> {
  const { issue: issueParam } = await params;
  const num = Number.parseInt(issueParam, 10);
  if (!Number.isFinite(num) || num < 1) {
    return { title: "Issue — Queue" };
  }
  return {
    title: `Issue ${String(num).padStart(2, "0")} — Queue`,
  };
}

export default async function MagazineIssuePage({
  params,
}: {
  params: Promise<{ issue: string }>;
}) {
  const { issue: issueParam } = await params;
  const num = Number.parseInt(issueParam, 10);
  if (!Number.isFinite(num) || num < 1) {
    notFound();
  }
  return <MagazineReader issueNumber={num} />;
}
