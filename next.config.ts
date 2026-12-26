import type { NextConfig } from "next";
import { STATIC_SECURITY_HEADER_LIST } from "./src/lib/security/headers";

// Docker builds opt into the self-contained standalone server bundle
// (see docker/web.Dockerfile). Local and CI builds keep the standard output so
// `next start` works directly.
const nextConfig: NextConfig = {
  ...(process.env.NEXT_OUTPUT === "standalone"
    ? { output: "standalone" as const }
    : {}),
  poweredByHeader: false,
  reactStrictMode: true,
  // The per-request Content-Security-Policy is added by `src/proxy.ts` so it
  // can carry a fresh nonce. Static headers are repeated here for every route.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: STATIC_SECURITY_HEADER_LIST,
      },
    ];
  },
  turbopack: {
    root: process.cwd(),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
