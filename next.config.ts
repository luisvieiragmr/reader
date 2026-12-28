import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  devIndicators: false,
  experimental: {
    agentUpgrade: "security",
  },
  images: {
    qualities: [75, 90],
    // Article photos come from whatever sites the reader follows.
    remotePatterns: [
      { protocol: "https", hostname: "**" },
      { protocol: "http", hostname: "**" },
    ],
  },
  outputFileTracingIncludes: {
    "/**/magazine/*/{print,pdf}": [
      "./node_modules/@fontsource-variable/*/files/*-latin-wght-*.woff2",
      "./node_modules/geist/dist/fonts/geist-mono/GeistMono-Variable.woff2",
      "./public/vendor/paged.min.js",
    ],
  },
  serverExternalPackages: [
    "@extractus/article-extractor",
    "unpdf",
    "pdfjs-dist",
    "playwright-core",
    "pdf-lib",
    "qrcode",
  ],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
