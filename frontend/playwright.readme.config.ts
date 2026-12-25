import { defineConfig } from "@playwright/test";

// The two pictures in the README (docs/screenshots/readme/), taken from the public
// demo: `npm run screenshots:readme`. The demo answers from its own files, so this
// needs no backend, no key and no .env.local. Run it again after a design change.
const PORT = Number(process.env.README_PORT ?? 3211);

export default defineConfig({
  testDir: "./e2e/readme",
  testMatch: "**/*.shots.ts",
  outputDir: "./test-results/readme",
  reporter: "list",
  timeout: 60_000,
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 375, height: 826 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark",
    reducedMotion: "reduce",
    locale: "en-GB",
    timezoneId: "Europe/Oslo",
  },
  webServer: {
    command: `npm run build && npm run start -- -p ${PORT}`,
    url: `http://localhost:${PORT}/demo`,
    timeout: 300_000,
    reuseExistingServer: false,
    env: {
      // Addresses that nothing answers: a call to one of them fails the run below.
      NEXT_PUBLIC_API_URL: "http://127.0.0.1:9",
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:9",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "not-a-key",
    },
  },
});
