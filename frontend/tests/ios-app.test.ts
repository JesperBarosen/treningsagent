import { readFileSync } from "node:fs";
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
  it("a pull request gets no secret, no more than reading, and only GitHub's own actions", () => {
    const yml = read("../.github/workflows/ios-app.yml");
    expect(yml).not.toMatch(/secrets\.\w|environment:|pull_request_target|: write/);
    expect(yml).toMatch(/\npermissions:\n {2}contents: read\n/);
    expect(actions(yml).filter((a) => !a.startsWith("actions/"))).toEqual([]);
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
