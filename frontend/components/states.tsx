import type { ReactNode } from "react";
import { API_URL } from "@/lib/api";
import { OfflineIcon, RefreshIcon } from "./icons";

const SKELETON_RADIUS = { md: "rounded-md", lg: "rounded-lg" };

export function Skeleton({
  radius = "md",
  className = "",
}: {
  radius?: keyof typeof SKELETON_RADIUS;
  className?: string;
}) {
  return <div aria-hidden="true" className={`${SKELETON_RADIUS[radius]} bg-sunken ${className}`} />;
}

export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <div className="mb-3 text-ink-muted">
        {icon}
      </div>
      <h2 className="font-display text-lg font-bold">{title}</h2>
      {children && <div className="mt-1 max-w-xs text-sm text-ink-muted">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** For a failed load. `offline` (status null) means the backend wasn't reachable. */
export function ErrorState({
  offline,
  message,
  onRetry,
}: {
  offline: boolean;
  message: string;
  onRetry: () => void;
}) {
  return (
    <div role="alert">
      <EmptyState
        icon={<OfflineIcon size={26} />}
        title={offline ? "Can't reach the backend" : "Something went wrong"}
        action={
          <Button onClick={onRetry}>
            <RefreshIcon size={18} /> Try again
          </Button>
        }
      >
        {offline ? <OfflineHint /> : message}
      </EmptyState>
    </div>
  );
}

/** What to do when the backend can't be reached. The API hint is for
 *  developers only; people using the app get plain advice. */
export function OfflineHint() {
  if (process.env.NODE_ENV !== "development") return <>Check your connection and try again.</>;
  return (
    <>
      Is the API running at <code className="font-medium whitespace-nowrap text-ink">{API_URL}</code>? Start
      it with <code className="font-medium whitespace-nowrap text-ink">uv run uvicorn api:app</code>.
    </>
  );
}

/** Grows a control's hit area 4 px above and below without changing how it
 *  looks, so a 36 px pill inside a padded group is a 44 px target (DESIGN.md:
 *  every tap target at least 44x44). Needs no `overflow-hidden` on the control. */
export const HIT_AREA_Y = "relative before:absolute before:inset-x-0 before:-inset-y-1";

const GHOST_INK = { ghost: "text-ink", accent: "text-accent", danger: "text-danger" };

export function Button({
  variant = "primary",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  /** `accent` and `danger` are ghost buttons with the colour of the word. A text
   *  colour in `className` would compete with the variant's own, and may lose. */
  variant?: "primary" | "ghost" | "accent" | "danger";
}) {
  const look =
    variant === "primary"
      ? // Disabled: elevated with faint text, never a muddy half-transparent accent.
        "bg-accent text-on-accent hover:opacity-90 disabled:bg-elevated disabled:text-faint disabled:hover:opacity-100"
      : `${GHOST_INK[variant]} hover:bg-sunken disabled:opacity-40`;
  return (
    <button
      type="button"
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-md px-5 text-sm font-bold transition ${look} ${className}`}
      {...props}
    />
  );
}
