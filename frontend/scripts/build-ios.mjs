// npm run build:ios: builds the app's pages as plain files (out/) and puts them in the Xcode project.
// Works on every computer; only what Xcode itself does needs a Mac. docs/ios-app.md
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Never from .env.local: a test build with the real addresses would sign in at the real project.
const missing = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_API_URL"].filter((name) => !process.env[name]);
if (missing.length) {
  console.error(`build:ios: set ${missing.join(", ")}. "npm run test:app" sets them to the mocks (docs/ios-app.md).`);
  process.exit(1);
}

const cwd = fileURLToPath(new URL("..", import.meta.url));
const bin = (name) => fileURLToPath(new URL(`../node_modules/${name}`, import.meta.url));

function run(...args) {
  const { status } = spawnSync(process.execPath, args, { cwd, stdio: "inherit", env: { ...process.env, NEXT_PUBLIC_APP: "ios" } });
  if (status !== 0) process.exit(status ?? 1);
}

run(bin("next/dist/bin/next"), "build");
// "sync" also links the plugins for Swift, and Windows does not let it make those links.
run(bin("@capacitor/cli/bin/capacitor"), process.platform === "darwin" ? "sync" : "copy", "ios");
