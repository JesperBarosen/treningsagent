// The app's colour palette (feat/palette-picker): seven palettes, chosen on
// You → Colours. The palette's tokens live in app/globals.css as
// [data-palette="<id>"] blocks; this sets the attribute on <html>. Like the
// theme, discreet mode and the chart palette, the choice is saved per device
// in localStorage (there is no backend store for preferences). Alpenglød is the
// default and sets no attribute. The theme (Light, Dark, System) is separate:
// every palette has both, except Papir, which is light only and shows
// Alpenglød dark in dark mode.

export const PALETTE_IDS = ["alpenglod", "fjord", "gran", "myr", "tjaere", "kobber", "papir"] as const;
export type PaletteId = (typeof PALETTE_IDS)[number];

export const PALETTES: { id: PaletteId; name: string; hint?: string }[] = [
  { id: "alpenglod", name: "Alpenglød" },
  { id: "fjord", name: "Fjord" },
  { id: "gran", name: "Gran" },
  { id: "myr", name: "Myr" },
  { id: "tjaere", name: "Tjære og rosa" },
  { id: "kobber", name: "Is og kobber" },
  { id: "papir", name: "Papir", hint: "Light only. Dark mode shows Alpenglød." },
];

export const APP_PALETTE_KEY = "treningsagent.palette";
export const DEFAULT_PALETTE: PaletteId = "alpenglod";
const ATTR = "data-palette";
const CHANGE_EVENT = "treningsagent:palette";

const isPalette = (p: unknown): p is PaletteId => typeof p === "string" && (PALETTE_IDS as readonly string[]).includes(p);

/** The saved palette, or Alpenglød when nothing valid is saved or storage is blocked. */
export function readAppPalette(): PaletteId {
  try {
    const saved = localStorage.getItem(APP_PALETTE_KEY);
    if (isPalette(saved)) return saved;
  } catch {}
  return DEFAULT_PALETTE;
}

/** Sets data-palette on <html>; the default removes it. */
export function applyAppPalette(palette: PaletteId, doc: Document = document): void {
  if (palette === DEFAULT_PALETTE) doc.documentElement.removeAttribute(ATTR);
  else doc.documentElement.setAttribute(ATTR, palette);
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

/** Runs in <head> before the page paints, so a saved palette never flashes
 *  Alpenglød first. Plain ES5, no imports. */
export const PALETTE_SCRIPT = `(function(){try{var p=localStorage.getItem(${JSON.stringify(APP_PALETTE_KEY)});if(${JSON.stringify(PALETTE_IDS.slice(1))}.indexOf(p)>=0)document.documentElement.setAttribute("${ATTR}",p)}catch(e){}})()`;
