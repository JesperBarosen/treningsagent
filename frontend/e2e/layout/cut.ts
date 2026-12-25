// What large text and a narrow phone can do to a page (rest.layout.ts, you.layout.ts).
import type { Page } from "@playwright/test";

/** How far the page can be pushed sideways. Empty when it can't. */
export const wide = (page: Page) =>
  page.evaluate(() => [document.documentElement, document.querySelector("main")!].map((el) => el.scrollWidth - el.clientWidth).filter((n) => n > 0));

/** Text or a control that is cut off by its own box, or that lies over its neighbour in a row. */
export const cut = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const shown = document.querySelector("dialog[open]") ?? document.querySelector("main")!;
    for (const el of shown.querySelectorAll<HTMLElement>("*")) {
      const text = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
      if (!text || el.closest(".sr-only, svg, [aria-hidden=true]:not([data-day] *), details:not([open]) > :not(summary)") || !el.checkVisibility({ visibilityProperty: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      const name = el.textContent!.trim().slice(0, 30);
      // A long name may end in "…" after its two lines. A short one may not.
      const clamp = getComputedStyle(el).webkitLineClamp !== "none" && (el.clientWidth < 16 || (el.scrollHeight > el.clientHeight + 2 && el.textContent!.trim().length <= 24));
      if (clamp) out.push(`"${name}" is cut in ${el.clientWidth} px`);
      if (r.width < 2) continue;
      const row = el.closest('[role="radiogroup"], .overflow-x-auto > table'); // the chips, and a table of numbers, scroll in their own box
      if (!row && (r.left < -0.5 || r.right > innerWidth + 0.5)) out.push(`"${name}" runs out of the screen: ${Math.round(r.left)} to ${Math.round(r.right)}`);
      const day = el.closest("[data-day]")?.getBoundingClientRect();
      if (day && (r.left < day.left - 1 || r.right > day.right + 1)) out.push(`"${name}" is wider than its day`);
    }
    return out;
  });
