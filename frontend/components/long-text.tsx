"use client";

import { useState } from "react";
import { SENSITIVE } from "@/lib/discreet";

/** Text that a user wrote, in their own lines. A long one shows its start and a
 *  button for the rest, so what stands under it stays near. */
export function LongText({ text, before, className = "" }: { text: string; before?: string; className?: string }) {
  const [all, setAll] = useState(false);
  const long = text.length > 240 || text.split("\n").length > 6;
  return (
    <div>
      <p {...SENSITIVE} className={`whitespace-pre-line [overflow-wrap:anywhere] ${long && !all ? "line-clamp-5" : ""} ${className}`}>
        {before}
        {text}
      </p>
      {long && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="inline-flex min-h-11 items-center font-medium underline decoration-control underline-offset-[5px]"
        >
          {all ? "Show less" : "Show all"}
        </button>
      )}
    </div>
  );
}
