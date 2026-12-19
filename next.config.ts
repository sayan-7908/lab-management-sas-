import type { NextConfig } from "next";

// Docker builds opt into the self-contained standalone server bundle
// (see docker/web.Dockerfile). Local and CI builds keep the standard output so
// `next start` works directly.
const nextConfig: NextConfig = {
  ...(process.env.NEXT_OUTPUT === "standalone"
    ? { output: "standalone" as const }
    : {}),
  poweredByHeader: false,
  reactStrictMode: true,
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
