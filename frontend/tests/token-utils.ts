// Helpers for the colour tests: read token values from globals.css (or an
// in-memory copy of it, never by editing the file) and measure WCAG contrast.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_PALETTE, type PaletteId } from "@/lib/palettes";

export const css = readFileSync(join(__dirname, "..", "app", "globals.css"), "utf8").replaceAll("\r\n", "\n");

export const MODES = ["light", "dark"] as const;
export type Mode = (typeof MODES)[number];

/** The text between the braces of the first rule that starts with `selector`, then "," or " {". */
export function block(selector: string, source = css): string {
  const starts = [source.indexOf(`\n${selector},\n`), source.indexOf(`\n${selector} {`)].filter((i) => i >= 0);
  if (!starts.length) throw new Error(`${selector} not found`);
  const open = source.indexOf("{", Math.min(...starts));
  return source.slice(open + 1, source.indexOf("}", open));
}

/** The hex colours a block sets in one mode: `light-dark(#light, #dark)`, or one value for both. */
export function colours(body: string, mode: Mode): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [, name, one, light, dark] of body.matchAll(
    /--([\w-]+):\s*(?:(#[0-9a-f]{6})|light-dark\((#[0-9a-f]{6}), (#[0-9a-f]{6})\));/gi,
  )) {
    out[name] = (one ?? (mode === "light" ? light : dark)).toLowerCase();
  }
  return out;
}

/** Every palette's block ends with its swatch, so that names it, also for the default. */
const paletteSelector = (palette: PaletteId) => `[data-palette-swatch="${palette}"]`;

/** Every colour token a palette sets in one mode. */
export const tokens = (mode: Mode, palette: PaletteId = DEFAULT_PALETTE, source = css) =>
  colours(block(paletteSelector(palette), source), mode);

/** `share` (0 to 1) of `a` over the opaque `b`, as color-mix(in srgb) and an alpha over a ground do. */
export const mix = (a: string, b: string, share: number) =>
  `#${[1, 3, 5]
    .map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * share + parseInt(b.slice(i, i + 2), 16) * (1 - share)))
    .map((c) => c.toString(16).padStart(2, "0"))
    .join("")}`;

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.2 contrast ratio. */
export const ratio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
