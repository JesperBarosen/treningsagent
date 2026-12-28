import { defineConfig } from "@playwright/test";
import { AUTH_URL } from "./e2e/layout/mock-auth";
import { API } from "./e2e/mock-api";

// The iPhone app's pages in a browser: npm run test:app. It builds the app's files and serves them by
// the rule of the app's own router (scripts/app-files.mjs), with the mocks of the layout check. The
// Keychain is the plugin's stand-in for a browser. What only an iPhone can show is in
// ios/App/AppUITests, which GitHub runs in a simulator.
const PORT = Number(process.env.APP_PORT ?? 3300);
const serve = `node scripts/app-files.mjs ${PORT}`;

export default defineConfig({
  testDir: "./e2e/app",
  testMatch: "**/*.app.ts",
  outputDir: "./test-results/app",
  globalSetup: "./e2e/layout/global-setup.ts",
  reporter: "list",
  timeout: 60_000,
  use: { baseURL: `http://localhost:${PORT}`, colorScheme: "dark", viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  webServer: {
    command: process.env.APP_SKIP_BUILD ? serve : `npm run build:ios && ${serve}`,
    url: `http://localhost:${PORT}/sign-in`,
    reuseExistingServer: false,
    timeout: 300_000,
    env: { NEXT_PUBLIC_SUPABASE_URL: AUTH_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "layout-check", NEXT_PUBLIC_API_URL: API },
  },
});
