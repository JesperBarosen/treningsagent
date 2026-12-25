"use client";

import { useEffect, useRef, useSyncExternalStore, type KeyboardEvent } from "react";
import { CheckIcon } from "@/components/icons";
import { LineSection } from "@/components/line-section";
import { PageHeader } from "@/components/page-header";
import { Segmented } from "@/components/segmented";
import { SportMark } from "@/components/sport-mark";
import { DEFAULT_PALETTE, PALETTES, readAppPalette, saveAppPalette, subscribeAppPalette, type PaletteId } from "@/lib/palettes";
import { applyTheme, readTheme, saveTheme, subscribeTheme, type Theme } from "@/lib/theme";

const serverPalette = (): PaletteId => DEFAULT_PALETTE;
const serverTheme = (): Theme => "system";

/** The colours come from [data-palette-swatch] in globals.css, so a picture of a
 *  palette shows its own colours whatever palette is active. */
const GROUND = "border border-control bg-linear-to-b from-top to-canvas text-ink";

/** A run in the chosen palette: its ground, its marks and its button. */
function Preview({ id }: { id: PaletteId }) {
  return (
    <div data-palette-swatch={id} data-palette-preview="" aria-hidden="true" className={`@container rounded-lg p-5 ${GROUND}`}>
      <p className="text-lg">Easy run</p>
      <p className="text-[min(9.25rem,56cqi)] leading-[0.92] font-light tracking-[-0.055em]">10</p>
      <p className="mt-3 flex flex-wrap gap-x-4">
        <span className="flex items-center gap-2">
          <SportMark sport="running" done /> Run
        </span>
        <span className="flex items-center gap-2">
          <SportMark sport="climbing" done /> Climb
        </span>
      </p>
      <p className="mt-4 rounded-md bg-accent p-3 text-center font-semibold text-on-accent">Start session</p>
    </div>
  );
}

/** You → Colours: the palette, shown large as it is and picked from eight tiles,
 *  and light or dark. Both count at once and are kept on this device. */
export function ColoursView() {
  const palette = useSyncExternalStore(subscribeAppPalette, readAppPalette, serverPalette);
  const theme = useSyncExternalStore(subscribeTheme, readTheme, serverTheme);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  // In case the head script ran before Next put the theme-color metas in.
  useEffect(() => applyTheme(readTheme()), []);

  function onKeyDown(e: KeyboardEvent, i: number) {
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + PALETTES.length) % PALETTES.length;
    saveAppPalette(PALETTES[next].id);
    refs.current[next]?.focus();
  }

  return (
    <div className="flex flex-col gap-6 pb-12">
      <div>
        <PageHeader title="Colours" back="/you" />
        <div className="mt-3">
          <Preview id={palette} />
        </div>
      </div>

      <LineSection label="Pick one">
        <div role="radiogroup" aria-label="Colour palette" className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-3 sm:grid-cols-4">
          {PALETTES.map((p, i) => {
            const checked = p.id === palette;
            return (
              <div key={p.id}>
                <button
                  ref={(el) => {
                    refs.current[i] = el;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  aria-labelledby={`palette-${p.id}`}
                  aria-describedby={p.hint ? `palette-${p.id}-hint` : undefined}
                  tabIndex={checked ? 0 : -1}
                  onClick={() => saveAppPalette(p.id)}
                  onKeyDown={(e) => onKeyDown(e, i)}
                  className="block w-full rounded-lg aria-checked:ring-2 aria-checked:ring-ink aria-checked:ring-offset-2 aria-checked:ring-offset-canvas"
                >
                  <span data-palette-swatch={p.id} data-swatch-ground="" className={`flex min-h-19 items-center justify-between gap-2 rounded-lg px-4 py-3 text-left ${GROUND}`}>
                    <span id={`palette-${p.id}`} className="min-w-0 text-[1.0625rem] leading-6 font-medium [overflow-wrap:anywhere]">
                      {p.name}
                    </span>
                    <span data-swatch-dot="" aria-hidden="true" className="grid size-[26px] shrink-0 place-items-center rounded-full bg-accent text-on-accent">
                      {checked && <CheckIcon size={16} />}
                    </span>
                  </span>
                </button>
                {p.hint && (
                  <p id={`palette-${p.id}-hint`} className="mt-2 text-meta text-ink-muted">
                    {p.hint}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </LineSection>

      <LineSection label="Light or dark">
        <Segmented
          label="Light or dark"
          value={theme}
          onChange={saveTheme}
          options={[
            { value: "system", label: "Auto" },
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
          ]}
        />
        <p className="mt-3 text-meta text-ink-muted">Auto follows your phone or computer. Both choices are kept on this device.</p>
      </LineSection>
    </div>
  );
}
