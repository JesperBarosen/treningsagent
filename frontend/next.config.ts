import type { NextConfig } from "next";

// "npm run build:ios": plain files for the iPhone app, in out/ (docs/ios-app.md). Nothing there
// can answer a request, so what needs a server stays out: only .tsx files count as pages, which
// leaves out proxy.ts and app/auth/confirm/route.ts. The website's build is the same as before.
const app = process.env.NEXT_PUBLIC_APP === "ios";

const website: NextConfig = {
  cacheComponents: true,
  // So an error from the website says which line of our code it is (lib/report.ts). The code is
  // public on GitHub anyway.
  productionBrowserSourceMaps: true,
  partialPrefetching: true,
  // Every page the demo lacks (You, gyms and the rest) says so, and never
  // asks to sign in. afterFiles: the demo's own pages come first.
  rewrites: async () => ({
    beforeFiles: [],
    afterFiles: [{ source: "/demo/:path+", destination: "/demo/not-here" }],
    fallback: [],
  }),
};

const nextConfig: NextConfig = {
  ...(app ? { output: "export", pageExtensions: ["tsx"] } : website),
  // Also when it is not set, so the build can leave the app's lines out of the website's code.
  // The release is the commit that an error report names (lib/report.ts).
  env: { NEXT_PUBLIC_APP: app ? "ios" : "", NEXT_PUBLIC_RELEASE: process.env.VERCEL_GIT_COMMIT_SHA ?? "" },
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
