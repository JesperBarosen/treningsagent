import { defineConfig } from "@playwright/test";
import { AUTH_URL } from "./e2e/layout/mock-auth";
import { API } from "./e2e/mock-api";

// The qa agent's flows (.claude/agents/qa.md). It writes throwaway specs in
// .qa/<branch>/*.qa.ts (gitignored) and runs them with
//   QA_DIR=.qa/<branch> npx playwright test -c playwright.qa.config.ts
// The config builds and starts the app (next build + next start, not the dev
// server) on port 3200, or QA_PORT, with mock auth and the API answered by e2e/mock-api.ts,
// and stops the server afterwards. QA_SKIP_BUILD=1 reuses the last build.
// QA_REAL_API=1 leaves the API unmocked: start the real one first, from
// backend/, with a local database (tests/qa_server.py says how).
// MOCK_API_PORT and MOCK_AUTH_PORT move the other two, so two sessions can run at once.
const PORT = Number(process.env.QA_PORT ?? 3200);
const DIR = process.env.QA_DIR ?? ".qa";
const start = `npx next start --port ${PORT}`;

export default defineConfig({
  testDir: DIR,
  // *.qa.ts, so vitest (*.test.ts) never picks a flow up.
  testMatch: "**/*.qa.ts",
  outputDir: `./test-results/qa`,
  globalSetup: "./e2e/layout/global-setup.ts",
  reporter: "list",
  workers: 1,
  timeout: 120_000,
  use: { baseURL: `http://localhost:${PORT}`, colorScheme: "dark" },
  projects: [
    { name: "375", use: { viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } },
    { name: "1280", use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command: process.env.QA_SKIP_BUILD ? start : `npx next build && ${start}`,
    url: `http://localhost:${PORT}/sign-in`,
    reuseExistingServer: false,
    timeout: 600_000,
    env: {
      NEXT_PUBLIC_SUPABASE_URL: AUTH_URL,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "layout-check",
      NEXT_PUBLIC_API_URL: API,
    },
  },
});
