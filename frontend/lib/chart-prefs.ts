// Chart and Dashboard preferences (#61, design-visual V-L1): an alternative,
// colour-blind friendly chart palette and how much the Dashboard shows at once
// on a phone. Taste varies with age and education (Reinecke 2013), so the calm
// defaults can be changed. Like the theme and discreet mode, both are saved
// per device in localStorage. The palette is set as data-chart-palette on
// <html> before the first paint (globals.css swaps the chart tokens).

import { localStore } from "./demo/storage";
import { DEFAULT_PALETTE, type PaletteId } from "@/lib/palettes";

export type ChartPalette = "standard" | "cvd";
export type DashboardDensity = "summary" | "full";

export const PALETTE_KEY = "treningsagent.chartPalette";
export const DENSITY_KEY = "treningsagent.dashboardDensity";
const CHANGE_EVENT = "treningsagent:chart-prefs";
const ATTR = "data-chart-palette";

export const PALETTE_LABELS: Record<ChartPalette, { title: string; hint: string }> = {
  standard: { title: "Standard", hint: "The colours of the palette you picked." },
  cvd: {
    title: "Colour-blind friendly",
    hint: "Orange for running, blue for climbing. Easier to tell apart with any type of colour blindness.",
  },
};

type Preview = { light: [string, string]; dark: [string, string] };

/** Running and climbing chart colours, for the preview swatches on the Account
 *  page (the live tokens follow the active choice, so they can't show the other
 *  one). The standard charts take theirs from the app's palette (You → Colours);
 *  Papir is light only, so its dark half is Alpenglød's.
 *  tests/chart-prefs.test.tsx keeps all of these equal to globals.css. */
const STANDARD_PREVIEW: Record<PaletteId, Preview> = {
  mist: { light: ["#2d5eb4", "#15796f"], dark: ["#8bacf9", "#64d8cd"] },
  alpenglod: { light: ["#b8581c", "#00808a"], dark: ["#f08060", "#2fb3b6"] },
  fjord: { light: ["#005cec", "#98590d"], dark: ["#5b9bff", "#f2b366"] },
  gran: { light: ["#1f7748", "#72430a"], dark: ["#4fd18b", "#f0a74f"] },
  myr: { light: ["#856313", "#296e98"], dark: ["#e3b23c", "#8cc0e0"] },
  tjaere: { light: ["#cc1835", "#377149"], dark: ["#f39aa8", "#baddc5"] },
  kobber: { light: ["#1e708c", "#9d5627"], dark: ["#b9e2f0", "#d38450"] },
  papir: { light: ["#b5381a", "#1d6b74"], dark: ["#f08060", "#2fb3b6"] },
};
const CVD_PREVIEW: Preview = { light: ["#e5753c", "#0046ee"], dark: ["#f25a00", "#616eff"] };

/** The colours charts get with a chart palette, in the app's palette. */
export function palettePreview(chart: ChartPalette, app: PaletteId = DEFAULT_PALETTE): Preview {
  return chart === "cvd" ? CVD_PREVIEW : STANDARD_PREVIEW[app];
}

export const DENSITY_LABELS: Record<DashboardDensity, { title: string; hint: string }> = {
  summary: { title: "Summary first", hint: "Three numbers and a sentence, with each chart one tap away." },
  full: { title: "Everything open", hint: "Every chart open, as on a larger screen." },
};

function read(key: string): string | null {
  try {
    return localStore().getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStore().removeItem(key);
    else localStore().setItem(key, value);
  } catch {}
}

/** The saved palette, or "standard" when nothing valid is saved. */
export function readPalette(): ChartPalette {
  return read(PALETTE_KEY) === "cvd" ? "cvd" : "standard";
}

/** The saved density, or "summary" (the calm default) when nothing valid is saved. */
export function readDensity(): DashboardDensity {
  return read(DENSITY_KEY) === "full" ? "full" : "summary";
}

export function applyPalette(palette: ChartPalette, doc: Document = document): void {
  if (palette === "cvd") doc.documentElement.setAttribute(ATTR, "cvd");
  else doc.documentElement.removeAttribute(ATTR);
}

/** Defaults store nothing, so a later change of default reaches everyone who never chose. */
export function savePalette(palette: ChartPalette): void {
  write(PALETTE_KEY, palette === "standard" ? null : palette);
  applyPalette(palette);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function saveDensity(density: DashboardDensity): void {
  write(DENSITY_KEY, density === "summary" ? null : density);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** For useSyncExternalStore: a change here, or in another tab. */
export function subscribeChartPrefs(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key !== PALETTE_KEY && e.key !== DENSITY_KEY && e.key !== null) return;
    applyPalette(readPalette());
    onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** Runs in <head> before the page paints, so charts never flash in the other palette. Plain ES5. */
export const CHART_PREFS_SCRIPT = `(function(){try{if(localStorage.getItem(${JSON.stringify(PALETTE_KEY)})==="cvd")document.documentElement.setAttribute("${ATTR}","cvd")}catch(e){}})()`;
