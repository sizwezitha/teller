import type { NextConfig } from "next";

const edgePageCache = "public, max-age=0, s-maxage=300, stale-while-revalidate=600";
const immutableBuildCache = "public, max-age=31536000, immutable";

const nextConfig: NextConfig = {
  async headers() {
    return [
      {
        source: "/",
        headers: [{ key: "Cache-Control", value: edgePageCache }],
      },
      {
        source: "/pricing",
        headers: [{ key: "Cache-Control", value: edgePageCache }],
      },
      {
        source: "/_next/static/:path*",
        headers: [{ key: "Cache-Control", value: immutableBuildCache }],
      },
    ];
  },
};

export default nextConfig;
