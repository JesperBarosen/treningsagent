import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // So an error from the website says which line of our code it is (lib/report.ts). The code is
  // public on GitHub anyway.
  productionBrowserSourceMaps: true,
  env: { NEXT_PUBLIC_RELEASE: process.env.VERCEL_GIT_COMMIT_SHA ?? "" },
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
