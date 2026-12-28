export type MagazineArtStyle = {
  slug: string;
  name: string;
  coverInk: "light" | "dark";
  accentColor: string;
  styleBible: string;
  coverCompositionRules: string;
  plateCompositionRules: string;
};

export const MAGAZINE_ART_STYLES: readonly MagazineArtStyle[] = [
  {
    slug: "bauhaus",
    name: "Bauhaus Geometric Print",
    coverInk: "dark",
    accentColor: "#c9352b",
    styleBible: [
      "Medium: Authentic 1920s Dessau Bauhaus geometric exhibition poster and printmaking artwork on warm archival off-white cotton paper (#f3eee3), subtle screenprint and letterpress ink grain, crisp registration.",
      "Palette: Warm off-white cotton paper ground (#f3eee3), Bauhaus vermilion red (#d63a2f), ultramarine cobalt blue (#1d4696), cadmium ochre yellow (#e5b324), and deep matte carbon black (#141414).",
      "Visual Language: Bold modernist geometric abstraction inspired by Wassily Kandinsky, Herbert Bayer, and Laszlo Moholy-Nagy — intersecting circles, quarter-arcs, cantilevered rectangles, diagonal architectural axes, balanced negative space, crisp flat color planes with subtle tactile paper texture.",
      "Strict Negative Constraints: Absolutely NO text, NO letters, NO numbers, NO typography, NO words, NO borders, NO frames, NO watermarks, NO photorealism, NO 3D glossy renders.",
    ].join("\n"),
    coverCompositionRules:
      "Leave the upper third of the composition calm, light, and uncluttered warm off-white paper (#f3eee3) so a dark editorial serif masthead sits legibly over it. Anchor the dramatic Bauhaus geometric focal structure cleanly across the lower two-thirds.",
    plateCompositionRules:
      "Full-bleed 3:4 portrait editorial plate translating the article's core metaphor into pure Bauhaus geometric forms, crisp architectural planes, circles, arcs, and balanced tension on the same warm archival paper stock.",
  },
  {
    slug: "nocturnal-gouache",
    name: "Nocturnal Gouache Folk Tableau",
    coverInk: "light",
    accentColor: "#1d5b47",
    styleBible: [
      "Medium: Matte opaque gouache painting on textured cold-press cotton paper, delicate visible brushwork, quiet poetic literary magazine editorial illustration.",
      "Palette: Deep nocturnal pine green (#132c22), midnight pond indigo (#0c1f24), warm cream moonlight, dusty rose (#e39ba6), muted coral-vermilion (#d95b43), and pale ochre gold.",
      "Visual Language: Contemplative storybook editorial realism with rich botanical silhouettes, quiet still water reflections, and warm hand-painted light.",
      "Strict Negative Constraints: Absolutely NO text, NO letters, NO numbers, NO borders, NO frames, NO watermarks, NO neon sci-fi glow.",
    ].join("\n"),
    coverCompositionRules:
      "Leave the upper third of the composition quiet dark nocturnal sky or deep pine canopy so a crisp white serif masthead reads effortlessly over it.",
    plateCompositionRules:
      "Full-bleed 3:4 portrait matte gouache editorial plate matching the exact brushwork, paper grain, and twilight palette of the issue cover.",
  },
  {
    slug: "mediterranean-risograph",
    name: "Sun-Bleached Mediterranean Risograph",
    coverInk: "dark",
    accentColor: "#1c44c6",
    styleBible: [
      "Medium: Three-color tactile risograph print on warm bone-cream paper (#f5efe4), fine halftone grain, subtle ink overprint texture, crisp mid-century Italian architectural illustration.",
      "Palette: Warm bone-cream paper (#f5efe4), bold ultramarine cobalt (#1c44c6), sun-baked terracotta (#d4653f), muted ochre yellow (#dfb24c), and fine charcoal ink linework.",
      "Visual Language: Airy architectural elegance, sunlit geometric shadows, coastal forms, crisp draftsmanship.",
      "Strict Negative Constraints: Absolutely NO text, NO letters, NO numbers, NO borders, NO frames, NO watermarks.",
    ].join("\n"),
    coverCompositionRules:
      "Leave the upper third of the composition open warm bone-cream sky so a dark serif masthead sits cleanly over it.",
    plateCompositionRules:
      "Full-bleed 3:4 portrait risograph editorial print matching the exact halftone texture, ink overprint, and sun-drenched Mediterranean palette of the issue cover.",
  },
  {
    slug: "woodblock-indigo",
    name: "Japanese Woodblock & Indigo Ink",
    coverInk: "dark",
    accentColor: "#1d426c",
    styleBible: [
      "Medium: Traditional hand-carved woodblock print (mokuhanga) on warm handmade washi paper (#f4efe6), visible subtle woodgrain texture and soft bokashi ink gradation.",
      "Palette: Warm washi cream (#f4efe6), deep Prussian indigo (#193659), persimmon vermilion (#cf5338), sage moss (#5c755e), and sumi charcoal ink.",
      "Visual Language: Serene asymmetric composition, sweeping natural contours, crisp carved outlines, quiet contemplation.",
      "Strict Negative Constraints: Absolutely NO text, NO calligraphy, NO seals, NO characters, NO borders, NO frames, NO watermarks.",
    ].join("\n"),
    coverCompositionRules:
      "Leave the upper third open soft washi paper sky so a dark serif masthead reads effortlessly over it.",
    plateCompositionRules:
      "Full-bleed 3:4 portrait woodblock editorial plate matching the exact carved linework, washi texture, and indigo-persimmon palette of the issue cover.",
  },
  {
    slug: "swiss-cutout",
    name: "Mid-Century Paper Cutout",
    coverInk: "dark",
    accentColor: "#b83b28",
    styleBible: [
      "Medium: Tactile hand-cut matte colored paper collage on warm cream cotton board (#f6f2e9), crisp paper edges with whisper-soft paper-thin overlap shadows, inspired by mid-century literary book jackets.",
      "Palette: Warm cream (#f6f2e9), burnt sienna (#c44d34), deep forest olive (#2d4a3e), mustard ochre (#d9a13b), and charcoal ink (#1b1b19).",
      "Visual Language: Clever conceptual silhouettes, playful negative space, crisp organic and geometric paper cutouts.",
      "Strict Negative Constraints: Absolutely NO text, NO letters, NO numbers, NO borders, NO frames, NO watermarks.",
    ].join("\n"),
    coverCompositionRules:
      "Leave the upper third clean warm cream paper board so a dark serif masthead sits clearly at the top.",
    plateCompositionRules:
      "Full-bleed 3:4 portrait cut-paper editorial collage matching the exact paper texture, matte stock, and palette of the issue cover.",
  },
  {
    slug: "linocut-ochre",
    name: "Linocut Chiaroscuro & Ochre",
    coverInk: "light",
    accentColor: "#b57a28",
    styleBible: [
      "Medium: Hand-carved two-block linocut print with bold expressive gouge marks, rich matte black printing ink ground, warm golden ochre and raw linen highlights.",
      "Palette: Deep velvet printmaking black (#141312), warm antique ochre (#d49b3c), unbleached linen cream (#efe8d8), and muted rust (#a84c32).",
      "Visual Language: Dramatic woodcut/linocut chiaroscuro, rhythmic carved hatch lines, bold symbolic editorial imagery.",
      "Strict Negative Constraints: Absolutely NO text, NO letters, NO numbers, NO borders, NO frames, NO watermarks.",
    ].join("\n"),
    coverCompositionRules:
      "Keep the upper third deep matte velvet black linocut sky with minimal fine marks so a bright white serif masthead reads effortlessly.",
    plateCompositionRules:
      "Full-bleed 3:4 portrait linocut editorial plate matching the exact carved gouge texture and black-ochre-linen palette of the issue cover.",
  },
] as const;

export const DEFAULT_MAGAZINE_STYLE_SLUG = "bauhaus";

export function getMagazineArtStyle(slug?: string): MagazineArtStyle {
  if (slug) {
    const match = MAGAZINE_ART_STYLES.find((style) => style.slug === slug);
    if (match) {
      return match;
    }
  }
  return MAGAZINE_ART_STYLES[0];
}

export function selectIssueArtStyle({
  issueNumber,
  recentStyleSlugs,
  requestedStyleSlug,
}: {
  issueNumber: number;
  recentStyleSlugs: string[];
  requestedStyleSlug?: string;
}): MagazineArtStyle {
  if (requestedStyleSlug) {
    return getMagazineArtStyle(requestedStyleSlug);
  }
  // Issue 01 inaugurates the magazine in Bauhaus style.
  if (issueNumber <= 1) {
    return getMagazineArtStyle(DEFAULT_MAGAZINE_STYLE_SLUG);
  }
  const recent = new Set(
    recentStyleSlugs.slice(0, Math.max(1, MAGAZINE_ART_STYLES.length - 1)),
  );
  const nextFresh = MAGAZINE_ART_STYLES.find((style) => !recent.has(style.slug));
  if (nextFresh) {
    return nextFresh;
  }
  return MAGAZINE_ART_STYLES[(issueNumber - 1) % MAGAZINE_ART_STYLES.length];
}
