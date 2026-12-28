"use client";

import { useLayoutEffect } from "react";
import { ErrorPage } from "@/components/error-page";
import { figtree } from "@/lib/font";
import { applyAppPalette, readAppPalette } from "@/lib/palettes";
import { applyTheme, readTheme } from "@/lib/theme";
import "./globals.css";

/** When the layout itself crashed. It takes the place of the whole page, so it brings the font,
 *  the styles and the saved colours, and there is no menu. */
export default function GlobalError(props: { error: unknown; retry: () => void }) {
  useLayoutEffect(() => {
    applyTheme(readTheme());
    applyAppPalette(readAppPalette());
  }, []);
  return (
    <html lang="en" className={`${figtree.variable} antialiased`}>
      <body className="page-ground min-h-dvh px-5 font-sans">
        <title>This page stopped working · treningsagent</title>
        <main>
          <ErrorPage {...props} />
        </main>
      </body>
    </html>
  );
}
