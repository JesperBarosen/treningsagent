import { afterEach, describe, expect, it, vi } from "vitest";

// An error report names the commit it came from (lib/report.ts), and only next.config.ts
// puts that in the code of the page. A config has one `env`, so a second one further down
// takes the first away and nothing else fails: every branch that sets `env` runs this.

afterEach(() => vi.unstubAllEnvs());

describe("next.config.ts", () => {
  it.each(["", "ios"])("gives the release number to the build (NEXT_PUBLIC_APP is '%s')", async (app) => {
    vi.stubEnv("NEXT_PUBLIC_APP", app);
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "a1b2c3");
    vi.resetModules();
    const { default: config } = await import("../next.config");
    expect(config.env?.NEXT_PUBLIC_RELEASE).toBe("a1b2c3");
  });
});
