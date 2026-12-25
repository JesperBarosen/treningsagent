import type { ComponentProps, ReactNode, Ref } from "react";
import Link from "@/components/app-link";
import { API_URL } from "@/lib/api";
import { BUTTON, BUTTON_LOOK } from "./button-look";
import { OfflineIcon, RefreshIcon } from "./icons";

const SKELETON_RADIUS = { md: "rounded-md", lg: "rounded-lg" };

export function Skeleton({
  radius = "md",
  className = "",
}: {
  radius?: keyof typeof SKELETON_RADIUS;
  className?: string;
}) {
  return <div aria-hidden="true" className={`max-w-full ${SKELETON_RADIUS[radius]} bg-sunken ${className}`} />;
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
      <h2 className="text-xl font-medium">{title}</h2>
      {children && <div className="mt-1 max-w-xs text-meta text-ink-muted">{children}</div>}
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
      Is the API running at <code className="font-medium [overflow-wrap:anywhere] text-ink">{API_URL}</code>? Start
      it with <code className="font-medium [overflow-wrap:anywhere] text-ink">uv run uvicorn api:app</code>.
    </>
  );
}

/** Grows a control's hit area 4 px above and below without changing how it
 *  looks, so a 36 px pill inside a padded group is a 44 px target (DESIGN.md:
 *  every tap target at least 44x44). Needs no `overflow-hidden` on the control. */
export const HIT_AREA_Y = "relative before:absolute before:inset-x-0 before:-inset-y-1";

/** Three weights (DESIGN.md, "Inputs and controls"): one main action a screen (56 px, filled),
 *  an outlined second one (48 px), and the rest as underlined text (44 px). */
export function Button({
  variant = "primary",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  /** `danger` is a text button in red. A text colour in `className` would compete
   *  with the variant's own, and may lose. */
  variant?: keyof typeof BUTTON_LOOK;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      type="button"
      className={`${BUTTON} ${BUTTON_LOOK[variant]} ${className}`}
      {...props}
    />
  );
}

/** The same three weights on something that goes to another page. */
export function ButtonLink({
  variant = "primary",
  className = "",
  ...props
}: ComponentProps<typeof Link> & { variant?: Exclude<keyof typeof BUTTON_LOOK, "danger"> }) {
  return <Link className={`${BUTTON} text-center ${BUTTON_LOOK[variant]} ${className}`} {...props} />;
}
