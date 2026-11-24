import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Prisma engines must not be bundled into server chunks.
  serverExternalPackages: ["@prisma/client", "prisma"],
  poweredByHeader: false,
};

export default nextConfig;
