import type { AppLimit } from "@/lib/app-limit";

/** The app's limit for running, above an answer that goes past it (lib/app-limit.ts).
 *  Calm on purpose: ink on the page, a line under it, and no colour of an error. */
export function AppLimitNote({ limit }: { limit: AppLimit }) {
  return (
    <div data-testid="app-limit" className="mb-4 scroll-mt-3 border-b border-line-strong pb-4">
      <p className="text-sm font-semibold text-ink-muted">Limit from the app</p>
      <p data-large="" className="mt-1 text-2xl font-light tracking-[-0.02em] text-balance">
        {limit.limit}
      </p>
      <p className="mt-2">{limit.about} The answer below goes past it, so follow this limit.</p>
      {limit.later && <p className="mt-2">{limit.later}</p>}
    </div>
  );
}
