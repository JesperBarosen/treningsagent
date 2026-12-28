"use client";

import { ErrorPage } from "@/components/error-page";

/** A page that crashed. The menu stays, so every other page can be opened. */
export default function PageError(props: { error: unknown; retry: () => void }) {
  return <ErrorPage {...props} />;
}
