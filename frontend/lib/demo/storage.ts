// Browser storage, with the demo's switch: in the demo no key the real app uses
// is written, and only the visitor's own look (theme, colours, discreet mode)
// is read. Everything else lives in memory and is gone on reload.

import { isDemo } from "./mode";

const OWN_LOOK = new Set([
  "treningsagent.theme",
  "treningsagent.palette",
  "treningsagent.chartPalette",
  "treningsagent.discreet",
]);

/** null: removed in the demo, so the real value no longer shows through. */
const memory = new Map<string, string | null>();
const keys = () => [...memory].filter(([, v]) => v !== null).map(([k]) => k);

const demoStorage: Storage = {
  getItem: (k) => (memory.has(k) ? memory.get(k)! : OWN_LOOK.has(k) ? localStorage.getItem(k) : null),
  setItem: (k, v) => void memory.set(k, String(v)),
  removeItem: (k) => void memory.set(k, null),
  clear: () => memory.clear(),
  key: (i) => keys()[i] ?? null,
  get length() {
    return keys().length;
  },
};

export const localStore = (): Storage => (isDemo() ? demoStorage : localStorage);
export const sessionStore = (): Storage => (isDemo() ? demoStorage : sessionStorage);
