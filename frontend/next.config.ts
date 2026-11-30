import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  // API links from before the dashboards were merged. 307 keeps the method and body of a POST.
  async redirects() {
    return [
      { source: "/api/v1/:path*", destination: "/api/agri/:path*", permanent: false },
      { source: "/api/jobs/:path*", destination: "/api/mining/jobs/:path*", permanent: false },
      { source: "/api/:path(health|demo|verify)", destination: "/api/mining/:path", permanent: false },
    ];
  },
};

export default nextConfig;
