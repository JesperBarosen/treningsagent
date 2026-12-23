import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // Every page the demo lacks (You, gyms and the rest) says so, and never
  // asks to sign in. afterFiles: the demo's own pages come first.
  rewrites: async () => ({
    beforeFiles: [],
    afterFiles: [{ source: "/demo/:path+", destination: "/demo/not-here" }],
    fallback: [],
  }),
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
