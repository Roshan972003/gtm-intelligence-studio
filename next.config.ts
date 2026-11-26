import type { NextConfig } from "next";

// ADR-0002: cacheComponents/partialPrefetching from the scaffold are disabled.
const nextConfig: NextConfig = {
  // PGlite ships WASM + data files that must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite"],
  // CSV uploads (≤5 MB, see lib/crm/csv.ts) travel through server actions.
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
  turbopack: { rules: { "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" } } },
};

export default nextConfig;
