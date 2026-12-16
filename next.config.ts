import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ["better-sqlite3"],
  eslint: { ignoreDuringBuilds: true },
  experimental: {
    // Import only the icons and chart parts that each page uses.
    optimizePackageImports: ["lucide-react", "recharts"],
  },
};

export default nextConfig;
