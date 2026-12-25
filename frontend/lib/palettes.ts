// The app's colour palette: eight palettes, chosen on You → Colours. The colours
// live in app/globals.css as [data-palette="<id>"] blocks; this sets the
// attribute on <html>. Like the theme, discreet mode and the chart palette, the
// choice is saved per device in localStorage (there is no backend store for
// preferences). Mist is the default and sets no attribute. The theme (Light,
// Dark, System) is separate: every palette has both, except Papir, which is
// light only and shows Alpenglød dark in dark mode.

export const PALETTE_IDS = ["mist", "alpenglod", "fjord", "gran", "myr", "tjaere", "kobber", "papir"] as const;
export type PaletteId = (typeof PALETTE_IDS)[number];

export const PALETTES: { id: PaletteId; name: string; hint?: string }[] = [
  { id: "mist", name: "Mist" },
  { id: "alpenglod", name: "Alpenglød" },
  { id: "fjord", name: "Fjord" },
  { id: "gran", name: "Gran" },
  { id: "myr", name: "Myr" },
  { id: "tjaere", name: "Tjære og rosa" },
  { id: "kobber", name: "Is og kobber" },
  { id: "papir", name: "Papir", hint: "Light only. Dark mode shows Alpenglød." },
];

export const APP_PALETTE_KEY = "treningsagent.palette";
export const DEFAULT_PALETTE: PaletteId = "mist";

/** Each palette's --top, the colour a page starts with: the browser's own bar
 *  and the phone's status bar take it (theme-color). Equal to globals.css
 *  (tests/palettes.test.ts). */
export const PALETTE_TOP: Record<PaletteId, { light: string; dark: string }> = {
  mist: { light: "#d5dbe5", dark: "#222a37" },
  alpenglod: { light: "#e3ddd5", dark: "#231f1d" },
  fjord: { light: "#ebe6df", dark: "#192233" },
  gran: { light: "#ece7e1", dark: "#19241e" },
  myr: { light: "#ece7e1", dark: "#24251b" },
  tjaere: { light: "#ebe6df", dark: "#29201e" },
  kobber: { light: "#ebe6df", dark: "#212529" },
  papir: { light: "#e6e1d4", dark: "#231f1d" },
};

const ATTR = "data-palette";
const CHANGE_EVENT = "treningsagent:palette";

const isPalette = (p: unknown): p is PaletteId => typeof p === "string" && (PALETTE_IDS as readonly string[]).includes(p);

/** The saved palette, or Mist when nothing valid is saved or storage is blocked. */
export function readAppPalette(): PaletteId {
  try {
    const saved = localStorage.getItem(APP_PALETTE_KEY);
    if (isPalette(saved)) return saved;
  } catch {}
  return DEFAULT_PALETTE;
}

/** Gives the theme-color metas the top colour of the palette on <html>: an
 *  explicit Light or Dark for all of them, else each for its own media query. */
export function paintBrowserBar(doc: Document = document): void {
  const { theme, palette } = doc.documentElement.dataset;
  const top = PALETTE_TOP[isPalette(palette) ? palette : DEFAULT_PALETTE];
  doc.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((meta) => {
    const dark = theme ? theme === "dark" : (meta.getAttribute("media") ?? "").includes("dark");
    meta.content = dark ? top.dark : top.light;
  });
}

/** Sets data-palette on <html>; the default removes it. */
export function applyAppPalette(palette: PaletteId, doc: Document = document): void {
  if (palette === DEFAULT_PALETTE) doc.documentElement.removeAttribute(ATTR);
  else doc.documentElement.setAttribute(ATTR, palette);
  paintBrowserBar(doc);
}

/** Saves and applies a choice, and tells the picker (and other tabs) about it. */
export function saveAppPalette(palette: PaletteId): void {
  try {
    if (palette === DEFAULT_PALETTE) localStorage.removeItem(APP_PALETTE_KEY);
    else localStorage.setItem(APP_PALETTE_KEY, palette);
  } catch {}
  applyAppPalette(palette);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** For useSyncExternalStore: a change here or in another tab. */
export function subscribeAppPalette(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== APP_PALETTE_KEY && e.key !== null) return;
    applyAppPalette(readAppPalette());
    onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** Runs in <head> before the page paints, after THEME_SCRIPT, so a saved palette
 *  never flashes Mist first. Plain ES5, no imports. */
export const PALETTE_SCRIPT = `(function(){try{var p=localStorage.getItem(${JSON.stringify(APP_PALETTE_KEY)}),e=document.documentElement;if(${JSON.stringify(PALETTE_IDS.slice(1))}.indexOf(p)<0)return;e.setAttribute("${ATTR}",p);var c=${JSON.stringify(PALETTE_TOP)}[p],t=e.getAttribute("data-theme");document.querySelectorAll('meta[name="theme-color"]').forEach(function(m){m.content=(t?t==="dark":(m.getAttribute("media")||"").indexOf("dark")>=0)?c.dark:c.light})}catch(x){}})()`;
