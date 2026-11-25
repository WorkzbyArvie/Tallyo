import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Prisma engines must not be bundled into server chunks.
  // (PGlite + adapter are dev-only, loaded lazily in src/server/db.ts.)
  serverExternalPackages: ["@prisma/client", "prisma", "@electric-sql/pglite", "pglite-prisma-adapter"],
  poweredByHeader: false,
};

export default nextConfig;
