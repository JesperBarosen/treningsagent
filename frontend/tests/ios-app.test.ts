import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { appFile } from "../scripts/app-files.mjs";

const read = (file: string) => readFileSync(path.join(__dirname, "..", file), "utf8").replaceAll("\r\n", "\n");
const actions = (yml: string) => [...yml.matchAll(/uses:\s*(\S+)/g)].map((m) => m[1]);

describe("the iPhone app's files", () => {
  const exists = (f: string) => ["coach.html", "coach/chats.html", "demo/plan.html"].includes(f);

  it.each([
    ["/", "index.html"],
    ["/coach", "coach.html"],
    ["/coach/", "coach.html"],
    ["/coach/chats", "coach/chats.html"],
    ["/coach.txt", "coach.txt"],
    ["/_next/static/a.js", "_next/static/a.js"],
    ["/demo/plan", "demo/plan.html"],
    ["/demo/gyms", "demo/not-here.html"],
    ["/nothing", "404.html"],
  ])("%s is %s", (address, file) => expect(appFile(address, exists)).toBe(file));

  it("the router in Swift names the same files", () => {
    const swift = read("ios/App/App/AppRouter.swift");
    for (const part of ["/index.html", '".html"', 'hasPrefix("demo/")', "/demo/not-here.html", "/404.html"]) expect(swift).toContain(part);
  });

  it("the Keychain package is pinned, and the app asks for nothing in the clear", () => {
    const { pins } = JSON.parse(read("ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved"));
    expect(pins).toEqual([expect.objectContaining({ identity: "keychain-swift", state: { revision: "5e1b02b6a9dac2a759a1d5dbc175c86bd192a608", version: "24.0.0" } })]);
    const { dependencies } = JSON.parse(read("package.json"));
    for (const name of ["@aparajita/capacitor-secure-storage", "@capacitor/core", "@capacitor/ios"]) expect(dependencies[name], name).toMatch(/^\d/);
    expect(read("ios/App/App/Info.plist")).not.toContain("NSAppTransportSecurity");
  });
});

describe("the workflows of the iPhone app", () => {
  it.each(["ios-app", "ios-simulator"])("%s: a pull request gets no secret, no more than reading, and only GitHub's own actions", (name) => {
    const yml = read(`../.github/workflows/${name}.yml`);
    expect(yml).not.toMatch(/secrets\.\w|environment:|pull_request_target|: write/);
    expect(yml).toMatch(/\npermissions:\n {2}contents: read\n/);
    expect(actions(yml).filter((a) => !a.startsWith("actions/"))).toEqual([]);
  });

  const paths = (name: string) => {
    const on = read(`../.github/workflows/${name}.yml`).split("\npermissions:")[0];
    return [...on.matchAll(/^ {6}- "(.+)"$/gm)].map((m) => m[1]);
  };
  // GitHub's rule for the two forms these lists use: a whole path, or a folder with everything in it.
  const starts = (name: string, changed: string) => paths(name).some((p) => (p.endsWith("/**") ? changed.startsWith(p.slice(0, -2)) : p === changed));

  it.each(["app/today/today-view.tsx", "app/plan/page.tsx", "app/chat.tsx", "components/session-card.tsx", "lib/api.ts", "app/globals.css", "tests/ios-app.test.ts"])(
    "a change in %s starts the pages, and no Mac",
    (f) => {
      expect(starts("ios-app", `frontend/${f}`)).toBe(true);
      expect(starts("ios-simulator", `frontend/${f}`)).toBe(false);
    },
  );

  it.each([
    "ios/App/App/AppRouter.swift", "ios/App/AppUITests/AppUITests.swift", "capacitor.config.ts", "scripts/build-ios.mjs", "next.config.ts", "package.json", "package-lock.json",
    "lib/app-session.ts", "lib/end-session.ts", "lib/is-app.ts", "lib/supabase/cookie-jar.ts", "components/app-gate.tsx", "app/layout.tsx",
    "app/sign-in/sign-in-form.tsx", "components/entry-page.tsx", "components/demo/try-demo.tsx", "components/nav.tsx", "lib/keyboard.ts", "e2e/layout/mock-auth.ts",
  ])("a change in %s starts the simulator", (f) => {
    expect(existsSync(path.join(__dirname, "..", f)), "the file has moved: change the list too").toBe(true);
    expect(starts("ios-app", `frontend/${f}`)).toBe(true);
    expect(starts("ios-simulator", `frontend/${f}`)).toBe(true);
  });

  it("only the simulator needs a Mac, it can start by hand, and every part on its list is there", () => {
    expect(read("../.github/workflows/ios-app.yml")).not.toMatch(/xcode|macos|simctl/i);
    expect(read("../.github/workflows/ios-app.yml")).toMatch(/\non:\n {2}pull_request:\n {4}paths:\n/);
    expect(read("../.github/workflows/ios-simulator.yml")).toMatch(/\non:\n {2}workflow_dispatch:\n {2}pull_request:\n {4}paths:\n/);
    for (const p of paths("ios-simulator")) expect(existsSync(path.join(__dirname, "../..", p.replace("/**", ""))), p).toBe(true);
  });

  it("only the two tests that take pictures get a second try, never the sign-in tests", () => {
    const runs = read("../.github/workflows/ios-simulator.yml").split("\n").filter((l) => /^ +run \w+ /.test(l));
    const names = (lines: string[]) => lines.flatMap((l) => [...l.matchAll(/AppUITests\/(test\w+)/g)].map((m) => m[1])).sort();
    const again = runs.filter((l) => l.includes("again") || l.includes("-retry-tests-on-failure"));
    expect(names(again)).toEqual(["testSignInPageAndDemoInTheDark", "testSignInPageAndDemoInTheLight"]);
    expect(names(runs.filter((l) => !again.includes(l)))).toEqual(["testANewInstallStartsSignedOut", "testSignInSurvivesARestart"]);
  });

  it("each sign-in test gets a phone that was just restarted, and starts the app itself for the first time", () => {
    const steps = read("../.github/workflows/ios-simulator.yml").split("\n").map((l) => l.trim());
    for (const name of ["testSignInSurvivesARestart", "testANewInstallStartsSignedOut"]) {
      expect(steps[steps.findIndex((l) => l.startsWith("run ") && l.endsWith(name)) - 1], name).toBe("fresh");
    }
    const fresh = steps.slice(steps.indexOf("fresh() {"), steps.indexOf("return 1"));
    expect(fresh.join("\n")).not.toContain("APP_ID"); // a crash of our app at its start must fail the test, not the restart
  });

  it("every file that uses a plugin of the app is on the list", () => {
    const all = ["app", "components", "lib"].flatMap((d) => readdirSync(path.join(__dirname, "..", d), { recursive: true, encoding: "utf8" }).map((f) => `${d}/${f.replaceAll("\\", "/")}`));
    const plugins = all.filter((f) => /\.tsx?$/.test(f) && /@capacitor\/|@aparajita\//.test(read(f)));
    expect(plugins).toContain("lib/app-session.ts");
    expect(plugins.filter((f) => !starts("ios-simulator", `frontend/${f}`))).toEqual([]);
  });

  it("Apple's key is only in a job that waits for approval, on main, with no npm and no third party", () => {
    const yml = read("../.github/workflows/testflight.yml");
    const [before, upload] = yml.split("\n  upload:\n");
    expect(yml).toMatch(/\non:\n {2}workflow_dispatch:\n\n/);
    expect(yml).toMatch(/\npermissions:\n {2}contents: read\n/);
    expect(before).not.toMatch(/secrets\.\w/);
    expect(before).toContain("if: github.ref == 'refs/heads/main'");
    expect(upload).toContain("if: github.ref == 'refs/heads/main'");
    expect(upload).toContain("environment: testflight");
    expect(upload).not.toMatch(/\b(npm|npx|node)\b|checkout/);
    expect(actions(upload)).toEqual(["actions/download-artifact@v4"]);
    expect(actions(yml).filter((a) => !a.startsWith("actions/"))).toEqual([]);
  });
});
