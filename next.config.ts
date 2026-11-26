import type { NextConfig } from "next";

// ADR-0002: cacheComponents/partialPrefetching from the scaffold are disabled in Phase 1.
// Our pages read a local file store at request time; revisit when moving to Neon (Phase 2+).
const nextConfig: NextConfig = {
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
