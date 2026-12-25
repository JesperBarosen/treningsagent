import type { Metadata } from "next";
import AppLink from "@/components/app-link";
import { InfoIcon } from "@/components/icons";
import { EmptyState } from "@/components/states";

export const metadata: Metadata = { title: "Not in the demo" };

/** Every page the demo lacks (You, gyms and the rest) lands here, never on /sign-in. */
export default function NotInDemoPage() {
  return (
    <div className="mx-auto max-w-content">
      <EmptyState
        icon={<InfoIcon size={26} />}
        title="This page is not in the demo."
        action={
          <AppLink
            href="/"
            className="inline-flex min-h-11 items-center justify-center rounded-md bg-accent px-5 text-sm font-semibold text-on-accent"
          >
            Back to Today
          </AppLink>
        }
      >
        The demo has Today, Plan, Coach, Sessions and Dashboard.
      </EmptyState>
    </div>
  );
}
