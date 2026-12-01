"use client";

import { useRef, useSyncExternalStore, type KeyboardEvent } from "react";
import { CheckIcon } from "@/components/icons";
import { PageHeader } from "@/components/page-header";
import { DEFAULT_PALETTE, PALETTES, readAppPalette, saveAppPalette, subscribeAppPalette, type PaletteId } from "@/lib/palettes";

const serverPalette = (): PaletteId => DEFAULT_PALETTE;

/** A palette's 32 px orb (flat: the orb colour, its rim and its ember heart; no
 *  gradient, the glow stays on Coach) and its three dots (accent, climb, strength). The
 *  colours come from [data-palette-swatch] in globals.css, so each row shows its
 *  own palette whatever palette is active. */
function Swatch({ id }: { id: PaletteId }) {
  return (
    <span
      data-palette-swatch={id}
      data-swatch-orb=""
      aria-hidden="true"
      className="flex size-8 shrink-0 items-center justify-center rounded-full border-2"
      style={{ background: "var(--orb)", borderColor: "var(--orb-hi)" }}
    >
      <span className="size-2.5 rounded-full" style={{ background: "var(--orb-ember)" }} />
    </span>
  );
}

function Dots({ id }: { id: PaletteId }) {
  return (
    <span data-palette-swatch={id} aria-hidden="true" className="flex shrink-0 items-center gap-1.5">
      {["--accent", "--climb", "--chart-strength"].map((v) => (
        <span key={v} data-swatch-dot="" className="size-2.5 rounded-full" style={{ background: `var(${v})` }} />
      ))}
    </span>
  );
}

/** You → Colours: one row per palette (64 px), a radio group. The choice applies
 *  at once and is saved on this device. */
export function ColoursView() {
  const palette = useSyncExternalStore(subscribeAppPalette, readAppPalette, serverPalette);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  function onKeyDown(e: KeyboardEvent, i: number) {
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + PALETTES.length) % PALETTES.length;
    saveAppPalette(PALETTES[next].id);
    refs.current[next]?.focus();
  }

  return (
    <div className="pb-12">
      <PageHeader title="Colours" back="/you" below="The colours of the whole app on this device. Light or dark stays as you set it." />
      <div role="radiogroup" aria-label="Colour palette" className="mt-4 divide-y divide-line border-b border-line">
        {PALETTES.map((p, i) => {
          const checked = p.id === palette;
          return (
            <button
              key={p.id}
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
              className="flex min-h-16 w-full items-center gap-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset"
            >
              <Swatch id={p.id} />
              <span className="min-w-0 flex-1">
                <span id={`palette-${p.id}`} className="block font-medium">
                  {p.name}
                </span>
                {p.hint && (
                  <span id={`palette-${p.id}-hint`} className="block text-meta text-ink-muted">
                    {p.hint}
                  </span>
                )}
              </span>
              <Dots id={p.id} />
              <span className="flex size-6 shrink-0 items-center justify-center text-accent">
                {checked && <CheckIcon size={20} />}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
