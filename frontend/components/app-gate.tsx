"use client";

import { useEffect, useState, type ReactNode } from "react";
import { isDemoPath } from "@/lib/demo/mode";
import { IS_APP } from "@/lib/is-app";
import { PUBLIC_PATHS } from "@/lib/supabase/config";
import { readTheme, subscribeTheme } from "@/lib/theme";

/** The clock and the battery take the colour that goes with the app's theme, not only the phone's. */
async function paintStatusBar(): Promise<void> {
  if (!IS_APP) return;
  const { SystemBars, SystemBarsStyle } = await import("@capacitor/core");
  const style = { system: SystemBarsStyle.Default, light: SystemBarsStyle.Light, dark: SystemBarsStyle.Dark }[readTheme()];
  await SystemBars.setStyle({ style }).catch(() => {});
}

/** The iPhone app only: nothing is drawn before the Keychain has been read, so every page knows who is
 *  signed in from the first moment. The start screen's colour shows until then. */
export function AppGate({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(!IS_APP);
  useEffect(() => {
    if (!IS_APP) return;
    void (async () => {
      const { sessionKept, startAppSession, wayFrom } = await import("@/lib/app-session");
      await startAppSession();
      const { pathname, origin } = window.location;
      const way = wayFrom(pathname, PUBLIC_PATHS.includes(pathname), isDemoPath(pathname));
      if (!way) return setReady(true);
      await sessionKept();
      window.location.replace(`${origin}${way}`);
    })().catch(() => setReady(true)); // the API still asks who it is
    void paintStatusBar();
    return subscribeTheme(() => void paintStatusBar());
  }, []);
  return ready ? children : null;
}
