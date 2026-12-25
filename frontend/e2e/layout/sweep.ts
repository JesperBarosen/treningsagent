// The sweep: measures a rendered page, not its classes. Every page of the app
// goes through it (sweep.layout.ts), at each width, theme and palette. It finds
//  - text under 4.5:1 against the pixels that are really behind it (a gradient,
//    a rising level, another element), read from a screenshot without the text;
//  - a control whose hit area is under 44 px, found by asking the page what a
//    finger would hit, so a grown hit area counts and a covered one does not;
//  - a page that scrolls sideways;
//  - something that stays under the menu when the page is scrolled to its end.
import type { Page } from "@playwright/test";
import sharp from "sharp";

/** What scrolls inside a screen that covers the page: a dark moment, the workout, a dialog.
 *  The last one is on top: a question over a run comes after the run.
 *  Behind a modal dialog the browser makes the page inert, so there only the dialog is measured. */
const COVERS = "[data-moment-scroll], [data-workout-scroll], dialog:modal";

export const MIN_CONTRAST = 4.5;
export const MIN_TARGET = 44;

type Rect = { x: number; y: number; width: number; height: number };
type TextRun = { text: string; rect: Rect; rgba: [number, number, number, number] };

/** The landing page's stage (app/welcome/landing.css) is one screen, and the scroll
 *  says what is on it. So it is measured as it stands, one step at a time. The phone on
 *  it is a picture, tilted and partly behind the button, so what lies behind a word there
 *  can't be told: its screens are measured flat, whole and one by one (sweep.layout.ts). */
const STAGE = "[data-site]:not([data-flow]) [data-stage]";

/** Every fault on the page as it is now, one line each. Empty when it is fine. */
export async function faults(page: Page): Promise<string[]> {
  await settle(page);
  const found = [...(await sideways(page)), ...(await underTheMenu(page))];
  // The rest is measured with the whole page in view, so one picture holds all of it.
  const phone = page.viewportSize()!;
  const height = await page.evaluate(([covers, stage]) => {
    const stands = document.querySelector(stage);
    if (stands && getComputedStyle(stands).position === "sticky") return window.innerHeight;
    const cover = [...document.querySelectorAll(covers)].at(-1);
    cover?.scrollTo(0, 0);
    if (cover) return window.innerHeight + cover.scrollHeight - cover.clientHeight;
    const main = document.querySelector("main");
    main?.scrollTo(0, 0);
    window.scrollTo(0, 0);
    // On Coach only the messages scroll.
    const messages = document.querySelector('[data-testid="messages"]');
    const inner = [main, messages].reduce((sum, el) => sum + (el ? el.scrollHeight - el.clientHeight : 0), 0);
    return Math.max(document.documentElement.scrollHeight, window.innerHeight + inner);
  }, [COVERS, STAGE]);
  try {
    if (height > phone.height) await page.setViewportSize({ width: phone.width, height });
    await settle(page);
    // A number that follows the screen's height grew with it.
    const more = await page.evaluate((covers) => { const el = [...document.querySelectorAll(covers)].at(-1); return el ? el.scrollHeight - el.clientHeight : 0; }, COVERS);
    if (more > 0) await page.setViewportSize({ width: phone.width, height: Math.max(height, phone.height) + more });
    await settle(page);
    found.push(...(await smallTargets(page)), ...(await faintText(page)));
  } finally {
    await page.setViewportSize(phone);
  }
  return found;
}

/** The fonts are in, nothing moves, and the dev server's own badge is away. */
async function settle(page: Page) {
  await page.evaluate(async () => {
    document.querySelectorAll("nextjs-portal").forEach((el) => el.remove());
    await document.fonts.ready;
    const moving = document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
    await Promise.race([Promise.allSettled(moving.map((a) => a.finished)), new Promise((r) => setTimeout(r, 1500))]);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
}

async function sideways(page: Page): Promise<string[]> {
  return page.evaluate((covers) => {
    const out: string[] = [];
    for (const el of [document.documentElement, document.querySelector("main"), [...document.querySelectorAll(covers)].at(-1)]) {
      if (!el || el.scrollWidth <= el.clientWidth) continue;
      const edge = el.getBoundingClientRect().left + el.clientWidth + 0.5;
      const widest = [...el.querySelectorAll("*")].find((c) => {
        const r = c.getBoundingClientRect();
        return r.width > 0 && r.right > edge && !(c.parentElement && c.parentElement !== el && c.parentElement.getBoundingClientRect().right > edge);
      });
      out.push(`sideways: <${el.tagName.toLowerCase()}> is ${el.scrollWidth} px wide in ${el.clientWidth} px, from "${(widest?.textContent ?? "").trim().slice(0, 40)}"`);
    }
    return out;
  }, COVERS);
}

async function underTheMenu(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const menu = document.querySelector("[data-tab-bar]");
    // Hidden or inert: a screen covers the page and the menu with it.
    if (!menu || document.querySelector("dialog:modal") || getComputedStyle(menu).position !== "fixed" || menu.closest("[inert]") || !menu.checkVisibility({ visibilityProperty: true })) return [];
    const top = menu.getBoundingClientRect().top;
    const main = document.querySelector("main");
    main?.scrollTo(0, main.scrollHeight);
    window.scrollTo(0, document.documentElement.scrollHeight);
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("main *")) {
      const holdsText = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
      if ((!holdsText && !el.matches("button, input, textarea, select, svg, img")) || el.closest(".sr-only")) continue;
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.top >= window.innerHeight) continue;
      // A row that scrolls inside its own box is not behind the menu when the box ends above it.
      let bottom = r.bottom;
      for (let p = el.parentElement; p && p !== main; p = p.parentElement) {
        if (getComputedStyle(p).overflowY !== "visible") bottom = Math.min(bottom, p.getBoundingClientRect().bottom);
      }
      if (bottom > top + 0.5) out.push(`under the menu: "${(el.textContent || el.getAttribute("aria-label") || el.tagName).trim().slice(0, 40)}" ends ${Math.round(bottom - top)} px below its top`);
    }
    return out;
  });
}

async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate((min) => {
    const out: string[] = [];
    const modal = document.querySelector("dialog:modal");
    const selector = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="radio"], [role="checkbox"], [role="tab"], [role="switch"], [role="menuitem"], [role="slider"]';
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      if (!el.checkVisibility({ visibilityProperty: true }) || el.closest("[inert]") || (modal && !modal.contains(el)) || el.matches(":disabled")) continue;
      // Neither seen nor tapped: a link in a step of the landing page that has faded out. It is measured on its own step.
      if (!el.checkVisibility({ opacityProperty: true }) && getComputedStyle(el).pointerEvents === "none") continue;
      const label = (el as HTMLInputElement).labels?.[0];
      const unseen = (e: Element) => e.matches(".sr-only:not(:focus)") || e.getBoundingClientRect().width < 2 || e.getBoundingClientRect().height < 2;
      // A checkbox for screen readers only: its label is what a finger hits.
      const target = unseen(el) && label ? label : el;
      if (unseen(target)) continue; // for screen readers only, like the skip link
      const r = target.getBoundingClientRect();
      // A link in running text is as tall as its line (WCAG 2.5.8, "Inline").
      if (el.tagName === "A" && getComputedStyle(el).display === "inline" && [...(el.parentElement?.childNodes ?? [])].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())) continue;
      // A source chip in the text of an answer stands on a 26 px line, so two of them can share a finger's
      // room. There 24 px is enough (WCAG 2.5.8), and only when the same paper has a row of its own under
      // the answer, which is measured here too. A chip in a card is a control like any other.
      const paper = el.closest("[data-answer-text]") && el.getAttribute("data-source")?.split(":c")[0];
      const hasRow = paper && [...document.querySelectorAll("[data-source-row]")].some((row) => row.getAttribute("data-source-row") === paper);
      const need = hasRow ? 24 : min;
      const hits = (x: number, y: number) => {
        const at = document.elementFromPoint(x, y);
        return !!at && (el.contains(at) || !!label?.contains(at));
      };
      // Bring a control in a sideways row into view first.
      if (r.left < 0 || r.right > window.innerWidth) target.scrollIntoView({ inline: "center", block: "nearest" });
      const box = target.getBoundingClientRect();
      const [cx, cy] = [box.left + box.width / 2, box.top + box.height / 2];
      const reach = (dx: number, dy: number) => {
        let n = 0;
        while (n < min && hits(cx + dx * (n + 0.5), cy + dy * (n + 0.5))) n++;
        return n;
      };
      // One pixel of slack: a box can start between two pixels.
      const [w, h] = [reach(1, 0) + reach(-1, 0), reach(0, 1) + reach(0, -1)];
      if (w < need - 1 || h < need - 1) {
        const name = el.getAttribute("aria-label") || label?.textContent || el.textContent || el.id;
        out.push(`target: "${name.trim().slice(0, 40)}" takes a tap on ${w}x${h} px`);
      }
    }
    return out;
  }, MIN_TARGET);
}

const HIDE_TEXT = `
  *, *::before, *::after, *::placeholder { -webkit-text-fill-color: transparent !important; text-decoration-color: transparent !important; text-shadow: none !important; caret-color: transparent !important; transition: none !important; }
  svg text, svg tspan { fill: transparent !important; }
  /* The browser's own icon in a date field is not text. */
  ::-webkit-calendar-picker-indicator { opacity: 0 !important; }`;

async function faintText(page: Page): Promise<string[]> {
  const runs = await page.evaluate((): TextRun[] => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const rgba = (colour: string): [number, number, number, number] => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = colour;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const out: TextRun[] = [];
    const paints = (e: Element) => {
      for (let p: Element | null = e; p; p = p.parentElement) if (getComputedStyle(p).opacity === "0") return false;
      return true;
    };
    // Behind a modal dialog nothing is measured, as for the targets. A chart's text would
    // be, because what lies over an svg does not count below.
    const modal = document.querySelector("dialog:modal");
    const stage = document.querySelector("[data-site]:not([data-flow]) [data-stage]");
    const picture = stage && getComputedStyle(stage).position === "sticky" ? stage.querySelector("[data-phone]") : null;
    const add = (el: Element, text: string, rect: DOMRect, colour: string) => {
      if (modal && !modal.contains(el)) return;
      if (rect.width < 2 || rect.height < 2) return;
      let alpha = 1;
      for (let e: Element | null = el; e; e = e.parentElement) alpha *= Number(getComputedStyle(e).opacity);
      const [r, g, b, a] = rgba(colour);
      if (a * alpha < 0.02) return;
      // Only text that is really on top here: not cut off by a scrolling row, not under a sheet.
      // What paints nothing, such as the unseen slider over the bars, hides nothing.
      const at = document.elementsFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2).find((e) => e.contains(el) || paints(e));
      const through = getComputedStyle(el).pointerEvents === "none" || !!el.closest("svg");
      if (!through && !(at && (el.contains(at) || at.contains(el)))) return;
      out.push({ text: text.trim().slice(0, 40), rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, rgba: [r, g, b, a * alpha] });
    };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!node.textContent?.trim() || !el || picture?.contains(el) || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) continue;
      if (!el.checkVisibility({ visibilityProperty: true }) || el.closest('.sr-only, :disabled, [aria-disabled="true"]')) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const style = getComputedStyle(el);
      const colour = el.closest("svg") && style.fill !== "none" ? style.fill : style.color;
      // A big number has a line that is lower than its font: measure the line.
      const line = parseFloat(style.lineHeight);
      for (const r of range.getClientRects()) {
        const over = line ? Math.max(0, r.height - line) / 2 : 0;
        // Of a name that ends in an ellipsis, the part that shows.
        let [left, right] = [r.left, r.right];
        // Of a text that is cut after some lines, only those.
        const cut = el.closest('[class*="line-clamp"]')?.getBoundingClientRect();
        if (cut && r.top + over >= cut.bottom - 1) continue;
        // Of a row that ends at the edge of its box, the part above it.
        let [top, bottom] = [r.top + over, r.bottom - over];
        for (let p: Element | null = el; p; p = p.parentElement) {
          const { overflowX, overflowY } = getComputedStyle(p);
          const clip = p.getBoundingClientRect();
          if (overflowX !== "visible") [left, right] = [Math.max(left, clip.left), Math.min(right, clip.right)];
          // Not of the page itself, and not of a line's own box, which is lower than its font.
          if (overflowY === "hidden" && p !== el && p !== document.body) [top, bottom] = [Math.max(top, clip.top), Math.min(bottom, clip.bottom)];
        }
        if (right > left && bottom > top) add(el, node.textContent, new DOMRect(left, top, right - left, bottom - top), colour);
      }
    }
    for (const el of document.querySelectorAll<HTMLInputElement>("input, textarea, select")) {
      if (/^(checkbox|radio|range|hidden)$/.test(el.type) || el.disabled || !el.checkVisibility({ visibilityProperty: true })) continue;
      const shows = el.value || el.placeholder;
      if (!shows) continue;
      // Inside its edge: in a small field that line is more than a twentieth of the box.
      const box = el.getBoundingClientRect();
      const edge = Math.max(el.clientLeft, el.clientTop) && 3;
      add(el, shows, new DOMRect(box.x + edge, box.y + edge, box.width - 2 * edge, box.height - 2 * edge), getComputedStyle(el, el.value ? null : "::placeholder").color);
    }
    return out;
  });

  const style = await page.addStyleTag({ content: HIDE_TEXT });
  const shot = await page.screenshot({ scale: "css", animations: "disabled" });
  await style.evaluate((el) => (el as HTMLElement).remove());
  const { data, info } = await sharp(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true });

  const out = new Set<string>();
  for (const { text, rect, rgba } of runs) {
    const ratios: number[] = [];
    const [x0, x1] = [Math.max(0, Math.ceil(rect.x)), Math.min(info.width, Math.floor(rect.x + rect.width))];
    const [y0, y1] = [Math.max(0, Math.ceil(rect.y)), Math.min(info.height, Math.floor(rect.y + rect.height))];
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * info.width + x) * 3;
        const ground = [data[i], data[i + 1], data[i + 2]];
        const ink = ground.map((c, k) => rgba[k] * rgba[3] + c * (1 - rgba[3]));
        ratios.push(contrast(ink, ground));
      }
    }
    if (!ratios.length) continue;
    // The weakest twentieth of the ground, so a hairline or an icon beside the text does not count.
    ratios.sort((a, b) => a - b);
    const worst = ratios[Math.floor(ratios.length * 0.05)];
    if (worst < MIN_CONTRAST - 0.05) out.add(`contrast: "${text}" is ${worst.toFixed(2)}:1`);
  }
  return [...out];
}

function contrast(a: number[], b: number[]): number {
  const lum = (c: number[]) => {
    const [r, g, bl] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
