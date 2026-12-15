import type { SVGProps } from "react";
import type { Sport } from "@/lib/api";

type IconProps = Omit<SVGProps<SVGSVGElement>, "strokeWidth"> & { size?: number };

/** Every line icon's stroke on screen, in px, whatever its size (DESIGN.md, Icons). */
const ICON_STROKE = 1.75;
/** The grid every icon is drawn on. */
const GRID = 24;

function Icon({ size = 20, children, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${GRID} ${GRID}`}
      fill="none"
      stroke="currentColor"
      strokeWidth={(ICON_STROKE * GRID) / size}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

/** A winding route with start and finish: running. */
export const RunIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="5" cy="18.5" r="2" />
    <path d="M7 18.5h7.5a3.5 3.5 0 0 0 0-7h-5a3.5 3.5 0 0 1 0-7H17" />
    <path d="m15 2 2.5 2.5L15 7" />
  </Icon>
);

/** A carabiner: climbing. */
export const ClimbIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9.5 3.5h3.2a4.3 4.3 0 0 1 4.2 5.2l-2.2 10.1a2.9 2.9 0 0 1-2.8 2.2h-2a3.6 3.6 0 0 1-3.5-4.3L8.3 4.5a1.2 1.2 0 0 1 1.2-1Z" />
    <path d="m14.3 7.2-1.6 7.3" />
  </Icon>
);

export const ChatIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M20 12.5a7.5 7.5 0 0 1-11 6.6L4 20l1-4.4A7.5 7.5 0 1 1 20 12.5Z" />
  </Icon>
);

export const ListIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="4" width="17" height="16" rx="3" />
    <path d="M3.5 9h17M8 13h8M8 16.5h5" />
  </Icon>
);

/** A calendar page: a training plan (#118). */
export const PlanIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="5" width="17" height="15.5" rx="3" />
    <path d="M3.5 10h17M8 3v4M16 3v4M8 14h3M8 17h6" />
  </Icon>
);

export const SendIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </Icon>
);

export const BoltIcon = (p: IconProps) => (
  <Icon {...p} stroke="none" fill="currentColor">
    <path d="M13.2 2 5 13.4h5.6L9.8 22 18 10.6h-5.6L13.2 2Z" />
  </Icon>
);

/** A microphone: on the coach orb, where it opens the keyboard (no voice yet). */
export const MicIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </Icon>
);

/** A four-point spark: "Talk to your coach". */
export const SparkIcon = (p: IconProps) => (
  <Icon {...p} stroke="none" fill="currentColor">
    <path d="M12 2l1.8 6.2L20 10l-6.2 1.8L12 18l-1.8-6.2L4 10l6.2-1.8z" />
  </Icon>
);

export const CheckIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Icon>
);

export const CloseIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Icon>
);

export const RefreshIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />
  </Icon>
);

export const PlusIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);

/** A map pin: a gym. */
export const PinIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z" />
    <circle cx="12" cy="10" r="2" />
  </Icon>
);

/** A painter's palette with three wells: the app's colours. */
export const PaletteIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.8 1.8-1.7 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.8-1.7 1.7-1.7H16a5 5 0 0 0 5-5c0-4-4-7.2-9-7.2z" />
    <circle cx="7.5" cy="11" r="1" />
    <circle cx="10.5" cy="7" r="1" />
    <circle cx="15" cy="7.5" r="1" />
  </Icon>
);

/** Up and down arrows, for reordering. */
export const ArrowUpIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m6 15 6-6 6 6" />
  </Icon>
);

export const ArrowDownIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m6 9 6 6 6-6" />
  </Icon>
);

export const ChevronIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m9 6 6 6-6 6" />
  </Icon>
);

/** An "i" in a circle: what the marks mean (Sessions' climb legend). */
export const InfoIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5M12 8h.01" />
  </Icon>
);

/** Two bars: a break from training. */
export const PauseIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9 5v14M15 5v14" />
  </Icon>
);

/** Three dots: a row's "More" menu. */
export const MoreIcon = (p: IconProps) => (
  <Icon {...p} stroke="none" fill="currentColor">
    <circle cx="5" cy="12" r="1.6" />
    <circle cx="12" cy="12" r="1.6" />
    <circle cx="19" cy="12" r="1.6" />
  </Icon>
);

/** A minus: the stepper's −. */
export const MinusIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 12h14" />
  </Icon>
);

export const OfflineIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M2 8.5a15 15 0 0 1 4.2-2.7M22 8.5A15 15 0 0 0 10.3 5M5.5 12a10 10 0 0 1 3.3-2M18.5 12a10 10 0 0 0-3-1.8M9 15.5a4.5 4.5 0 0 1 6 0" />
    <circle cx="12" cy="19" r="0.6" fill="currentColor" />
    <path d="m3 3 18 18" />
  </Icon>
);

/** Three columns of rising height: the dashboard. */
export const ChartIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 20h16" />
    <path d="M7 16v-4M12 16V8M17 16V5" />
  </Icon>
);

/** The sport's icon on its soft sport colour. */
/** A dumbbell: strength. */
export const StrengthIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6 7v10M18 7v10M3 10v4M21 10v4M6 12h12" />
  </Icon>
);

/** Four dots in a square: other training. */
export const OtherIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="8" cy="8" r="2" />
    <circle cx="16" cy="8" r="2" />
    <circle cx="8" cy="16" r="2" />
    <circle cx="16" cy="16" r="2" />
  </Icon>
);

const BADGE: Record<Sport, { Glyph: (p: IconProps) => React.ReactElement; colours: string }> = {
  running: { Glyph: RunIcon, colours: "bg-accent-soft text-accent" },
  climbing: { Glyph: ClimbIcon, colours: "bg-climb-soft text-climb" },
  // The series colour on a disc of itself, so it shows on raised tiles in dark mode too (#100).
  strength: { Glyph: StrengthIcon, colours: "bg-chart-strength/15 text-chart-strength" },
  other: { Glyph: OtherIcon, colours: "bg-sunken text-ink-muted" },
};

export function SportBadge({ sport, size = "md" }: { sport: Sport; size?: "sm" | "md" }) {
  const box = size === "sm" ? "size-8" : "size-10";
  const { Glyph, colours } = BADGE[sport];
  return (
    <span className={`${box} ${colours} grid shrink-0 place-items-center rounded-full`}>
      <Glyph size={size === "sm" ? 16 : 20} />
    </span>
  );
}

/** The sport's icon on its own, in the text colour (the plan timeline's blocks, #184). */
export function SportGlyph({ sport, ...p }: IconProps & { sport: Sport }) {
  const { Glyph } = BADGE[sport];
  return <Glyph {...p} />;
}

/** An envelope: the sign-in email. */
export const MailIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3" y="5" width="18" height="14" rx="2.5" />
    <path d="m4 7 8 6 8-6" />
  </Icon>
);

/** A key: the account page, where a password is set. */
export const KeyIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="8" cy="15" r="4" />
    <path d="m11 12 9-9M16 7l3 3M18 5l2 2" />
  </Icon>
);

/** An arrow leaving a door: sign out. */
export const SignOutIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M14 4h3.5A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5H14" />
    <path d="M10 8l-4 4 4 4M6 12h10" />
  </Icon>
);

/** A screen: the System theme (follow the device). */
export const MonitorIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M8 20h8M12 16v4" />
  </Icon>
);

/** A sun: the Light theme. */
export const SunIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
  </Icon>
);

/** An open eye: discreet mode is off, numbers are visible. */
export const EyeIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
    <circle cx="12" cy="12" r="3" />
  </Icon>
);

/** A crossed-out eye: discreet mode is on. */
export const EyeOffIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9.9 5.8A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.7 3.4M6.6 6.6C3.9 8.3 2.5 12 2.5 12S6 18.5 12 18.5c1.9 0 3.6-.7 5-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18" />
  </Icon>
);

/** A head and shoulders: the You tab. */
export const UserIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="8" r="3.5" />
    <path d="M5 20a7 7 0 0 1 14 0" />
  </Icon>
);

/** A crescent moon: the Dark theme. */
export const MoonIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" />
  </Icon>
);

/** Three quarters of a ring, for spinning: loading. */
export const SpinnerIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 3a9 9 0 1 0 9 9" />
  </Icon>
);

/** A clock turning back: an exercise's earlier sets (workout screen). */
export const HistoryIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1M3.5 4v4.5H8M12 7.5V12l3 2" />
  </Icon>
);
