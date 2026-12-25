"use client";

import Link from "@/components/app-link";
import { useEffect, useState } from "react";
import { currentUserName } from "@/lib/user-name";
import { UserIcon } from "./icons";

/** The way to You from Today: the first letter of the user's name, or a person
 *  when the account has no name. Not in the demo, which has no You page. */
export function Avatar({ className = "" }: { className?: string }) {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    void currentUserName().then(setName);
  }, []);
  return (
    <Link
      href="/you"
      aria-label="You"
      className={`grid size-11 shrink-0 place-items-center rounded-full border border-line bg-elevated text-base font-semibold text-ink ${className}`}
    >
      {name ? <span aria-hidden="true">{[...name][0].toLocaleUpperCase()}</span> : <UserIcon size={20} />}
    </Link>
  );
}
