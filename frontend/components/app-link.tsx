"use client";

// Every in-app link and navigation on a screen the demo shows goes through here
// (tests/demo-guard.test.ts): in the demo it stays inside /demo, where a page
// the demo lacks says so. Outside the demo this is Next's Link and router.

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, type ComponentProps } from "react";
import { demoHref, isDemoPath } from "@/lib/demo/mode";

const useInDemo = () => isDemoPath(usePathname() ?? "");

export default function AppLink({ href, ...props }: ComponentProps<typeof Link>) {
  const demo = useInDemo();
  return <Link href={demo && typeof href === "string" ? demoHref(href) : href} {...props} />;
}

export function useAppRouter(): ReturnType<typeof useRouter> {
  const router = useRouter();
  const demo = useInDemo();
  return useMemo(
    () =>
      demo
        ? {
            ...router,
            push: (href, options) => router.push(demoHref(href), options),
            replace: (href, options) => router.replace(demoHref(href), options),
          }
        : router,
    [router, demo],
  );
}
