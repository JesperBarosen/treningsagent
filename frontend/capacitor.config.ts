import type { CapacitorConfig } from "@capacitor/cli";

// The iPhone app (docs/ios-app.md): the files of "npm run build:ios" in a native shell.
const config: CapacitorConfig = {
  appId: "com.jesperbarosen.treningsagent",
  appName: "Treningsagent",
  webDir: "out",
  loggingBehavior: "none", // plugin calls carry the sign-in, and a log can be read from a computer
  ios: {
    contentInset: "never", // the pages keep clear of the notch and the home bar themselves
  },
};

export default config;
