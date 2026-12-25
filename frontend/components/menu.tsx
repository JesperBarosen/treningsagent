"use client";

import dynamic from "next/dynamic";
import { useSelectedLayoutSegment } from "next/navigation";
import { LANDING_PATH } from "@/lib/supabase/config";

/** The menu's own code comes with the sign-in library, so it is a file of its own. */
const TabBar = dynamic(() => import("./nav").then((m) => m.TabBar));

/** The menu on every page but the landing page, which has neither the menu nor
 *  its code. The address can't tell them apart: both are at "/" (proxy.ts). */
export function Menu() {
  return useSelectedLayoutSegment() === LANDING_PATH.slice(1) ? null : <TabBar />;
}
