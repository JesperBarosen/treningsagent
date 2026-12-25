/** The logo, Lap: a lap that is almost closed, with a dot that runs ahead. Drawn
 *  in the text colour. Decorative: the word beside it, or whatever it stands
 *  with, carries the meaning. scripts/icon.svg is the same drawing. */
export function Logo({ size = 32, className }: { size?: number; className?: string }) {
  const small = size < 48; // thicker lines, so it holds at the size of a word
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      stroke="currentColor"
      strokeWidth={small ? 6 : 5}
      strokeLinecap="round"
      className={className}
      aria-hidden="true"
      focusable="false"
      data-testid="logo"
    >
      <path d="M44.5 10.3A25 25 0 1 0 56.6 27.7" />
      <circle cx="52.5" cy="16.5" r={small ? 5.4 : 4.5} fill="currentColor" stroke="none" />
    </svg>
  );
}

/** The logo with the app's name: the menu on a wide screen, sign-in and the intro.
 *  The name is one word, so with large text it stops growing where a phone ends. */
export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-3 text-[min(1.25rem,7.5vw)] font-semibold ${className}`}>
      <Logo size={32} className="shrink-0" />
      treningsagent
    </span>
  );
}
