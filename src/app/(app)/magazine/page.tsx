import type { Metadata } from "next";
import { MagazineReader } from "@/components/magazine-reader";

export const metadata: Metadata = {
  title: "Magazine — Queue",
  description:
    "Your weekly Friday magazine assembled from saved articles, bookmarks, briefs, sources, and highlights.",
};

export default function MagazinePage() {
  return <MagazineReader />;
}
