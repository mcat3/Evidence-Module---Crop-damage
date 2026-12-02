import { randomUUID } from "node:crypto";

import type { NextConfig } from "next";

// A new ID for each build, so open tabs can tell when the site has been updated. The build can load this file more than
// once, in separate processes. They inherit the environment, so they all use the same ID.
process.env.SOLARIS_BUILD_ID ??= randomUUID();

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  env: { NEXT_PUBLIC_BUILD_ID: process.env.SOLARIS_BUILD_ID },
  // API links from before the dashboards were merged. 307 keeps the method and body of a POST.
  async redirects() {
    return [
      // Agri was renamed Agriculture on 2026-12-03. The query (?demo=, ?job=, &dup=1) is kept.
      { source: "/agri", destination: "/agriculture", permanent: false },
      { source: "/api/v1/:path*", destination: "/api/agri/:path*", permanent: false },
      { source: "/api/jobs/:path*", destination: "/api/mining/jobs/:path*", permanent: false },
      { source: "/api/:path(health|demo|verify)", destination: "/api/mining/:path", permanent: false },
    ];
  },
};

export default nextConfig;
