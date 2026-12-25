"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** Why something was not saved or deleted. The button that was tapped is disabled
 *  while it waits, which drops the focus: then it comes here, next to the way on. */
export function FormError({ children, className = "" }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body) ref.current?.focus();
  }, []);
  return (
    <p
      ref={ref}
      role="alert"
      tabIndex={-1}
      className={`rounded-md bg-danger-soft px-3 py-2 text-sm text-danger ${className}`}
    >
      {children}
    </p>
  );
}
