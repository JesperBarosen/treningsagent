// Guards for fix/you-subpages-style (DESIGN.md, "Defaults we avoid", Inputs):
// the old app bar is gone, inputs take their look from components/field.ts
// only, tabular figures sit on numbers and never on the body or inputs,
// titles carry no shadow or glow, the calendar's day numbers keep their
// contrast on the sport tints, and the shared segmented control's shape.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import tailwindcss from "@tailwindcss/postcss";
import postcss from "postcss";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { FIELD, FIELD_BARE, FIELD_BOX, TEXTAREA } from "@/components/field";
import { Segmented } from "@/components/segmented";
import { DAY_TINT, SPORT_TEXT } from "@/lib/calendar";
import { SPORT_COLOUR } from "@/lib/today";
import { css, ratio, THEMES, tokens } from "./token-utils";

const root = join(__dirname, "..");
function files(dir: string, ext = /\.(tsx?)$/): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path, ext);
    return ext.test(name) ? [path] : [];
  });
}
const rel = (p: string) => p.slice(root.length + 1).replaceAll("\\", "/");
const sources = [...files(join(root, "app")), ...files(join(root, "components"))];

/** Every <input>, <textarea> and <select> tag's own text, attributes included. */
function fieldTags(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/<(input|textarea|select)\b/g)) {
    // The tag ends at the first "/>" or ">" outside braces.
    let depth = 0;
    let i = m.index! + 1;
    for (; i < text.length; i++) {
      const c = text[i];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    out.push(text.slice(m.index, i + 1));
  }
  return out;
}

describe("the old app bar", () => {
  it("is gone: nothing under app/ imports it, and nav exports none", () => {
    for (const file of files(join(root, "app"))) {
      expect(readFileSync(file, "utf8"), rel(file)).not.toMatch(/\bTopBar\b/);
    }
    expect(readFileSync(join(root, "components", "nav.tsx"), "utf8")).not.toMatch(/function TopBar|export const TopBar/);
  });
});

describe("inputs", () => {
  it("are borderless 48 px fills on elevated with a 2 px accent ring on focus (components/field.ts)", () => {
    for (const cls of [FIELD, TEXTAREA, FIELD_BOX]) {
      expect(cls).toMatch(/\bmin-h-12\b/);
      expect(cls).toMatch(/\bbg-elevated\b/);
      expect(cls).toMatch(/ring-2\b[^"]*ring-accent|ring-accent[^"]*ring-2/);
      expect(cls).not.toMatch(/\bborder\b|border-(control|line)/);
    }
    expect(FIELD).toMatch(/\brounded-md\b/);
  });

  it("never set their own border colour anywhere outside the shared field styles", () => {
    for (const file of sources) {
      for (const tag of fieldTags(readFileSync(file, "utf8"))) {
        if (/type="(checkbox|radio|range)"/.test(tag)) continue;
        expect(tag, rel(file)).not.toMatch(/border-(control|line|accent|ink)/);
      }
    }
  });

  it("never use tabular figures (they widen . and @ in email addresses and prose)", () => {
    for (const cls of [FIELD, TEXTAREA, FIELD_BOX, FIELD_BARE]) expect(cls).not.toContain("tabular-nums");
    for (const file of sources) {
      for (const tag of fieldTags(readFileSync(file, "utf8"))) expect(tag, rel(file)).not.toContain("tabular-nums");
    }
  });
});

let compiled = "";
beforeAll(async () => {
  const from = join(root, "app", "globals.css");
  compiled = (await postcss([tailwindcss({ base: root })]).process(readFileSync(from, "utf8"), { from })).css;
}, 60_000);

describe("tabular figures and titles", () => {
  it("are not set on the body, which also turns off synthesised bold", () => {
    const body = compiled.match(/\bbody \{[^}]*\}/g)?.join("\n") ?? "";
    expect(body).not.toContain("tabular-nums");
    expect(body).toMatch(/font-synthesis: none/);
  });

  it("leave titles plain: no text shadow, drop shadow or glow on any page", () => {
    for (const file of sources) {
      expect(readFileSync(file, "utf8"), rel(file)).not.toMatch(/text-shadow|drop-shadow|textShadow/);
    }
    expect(css).not.toMatch(/text-shadow/);
  });
});

describe("the calendar's day numbers", () => {
  /** `share` % of `a` over the opaque `b`, as color-mix(… transparent) over the page does. */
  const mix = (a: string, b: string, share: number) =>
    `#${[1, 3, 5]
      .map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * share + parseInt(b.slice(i, i + 2), 16) * (1 - share)))
      .map((c) => c.toString(16).padStart(2, "0"))
      .join("")}`;
  const hex = (t: Record<string, string>, v: string) => t[v.replace(/var\(--(.*)\)/, "$1")];
  const sports = ["running", "climbing", "strength", "other"] as const;

  it("keep 4.5:1 on their own tint and on every other sport's tint (a two-sport split), in every theme", () => {
    for (const selector of Object.values(THEMES)) {
      const t = { ...tokens(":root"), ...tokens(selector) };
      for (const a of sports) {
        for (const b of sports) {
          const ground = mix(hex(t, SPORT_COLOUR[b]), t.canvas, DAY_TINT / 100);
          expect(ratio(hex(t, SPORT_TEXT[a]), ground), `${a} on ${b} in ${selector}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});

describe("the segmented control", () => {
  function setup() {
    const onChange = vi.fn();
    const view = render(
      <Segmented
        label="Sign-in method"
        value="link"
        onChange={onChange}
        options={[
          { value: "link", label: "Email link" },
          { value: "password", label: "Password" },
        ]}
      />,
    );
    return { onChange, view };
  }

  it("matches its radii: a 12 px track with 4 px padding and an 8 px selected segment, overflow hidden", () => {
    setup();
    const track = screen.getByRole("radiogroup", { name: "Sign-in method" });
    expect(track).toHaveClass("rounded-md", "p-1", "overflow-hidden", "bg-elevated");
    expect(track.className).not.toMatch(/rounded-full|border/);
    const fill = track.querySelector("[data-segment-fill]") as HTMLElement;
    expect(fill).toHaveClass("rounded-sm", "top-1", "bottom-1", "left-1", "bg-accent-soft");
    // Equal halves inside the padding, and a 150 ms slide that stops with reduced motion.
    expect(fill.style.width).toBe("calc(50% - 0.25rem)"); // (100% - 0.5rem) / 2, as jsdom writes it
    expect(fill).toHaveClass("duration-150", "motion-reduce:transition-none");
  });

  it("marks the selected segment with ink at 600, the rest muted, every segment 44 px", () => {
    setup();
    const [link, password] = screen.getAllByRole("radio");
    expect(link).toHaveAttribute("aria-checked", "true");
    for (const r of [link, password]) expect(r).toHaveClass("min-h-11", "aria-checked:font-semibold", "aria-checked:text-ink", "text-ink-muted");
  });

  it("moves the fill to the chosen segment, and the arrow keys choose", () => {
    const { onChange, view } = setup();
    const fill = () => screen.getByRole("radiogroup").querySelector("[data-segment-fill]") as HTMLElement;
    expect(fill().style.transform).toBe("translateX(0%)");
    act(() => {
      fireEvent.keyDown(screen.getByRole("radio", { name: "Email link" }), { key: "ArrowRight" });
    });
    expect(onChange).toHaveBeenCalledWith("password");
    view.rerender(
      <Segmented
        label="Sign-in method"
        value="password"
        onChange={onChange}
        options={[
          { value: "link", label: "Email link" },
          { value: "password", label: "Password" },
        ]}
      />,
    );
    expect(fill().style.transform).toBe("translateX(100%)");
  });

  it("is the one used by sign in, the Plan's view switch and the template editor's sport", () => {
    for (const file of ["app/sign-in/sign-in-form.tsx", "app/plan/plan-view.tsx", "app/templates/templates-view.tsx"]) {
      expect(readFileSync(join(root, file), "utf8"), file).toContain("<Segmented");
    }
  });
});
