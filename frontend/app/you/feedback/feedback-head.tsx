"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { BigTitle } from "@/components/big-number";
import { PageHeader } from "@/components/page-header";

/** From "Import my plan" the way back is that page, where the text and the corrections still are. */
function Head({ imported = false }: { imported?: boolean }) {
  return (
    <div>
      <PageHeader title="Send feedback" back={imported ? "/plan/import" : "/you"} />
      <div className="mt-3">
        <BigTitle as="p">What works, and what does not?</BigTitle>
      </div>
      {imported && <p className="mt-2 text-ink-muted">Your plan is not sent with your message. Write which week was read wrong, and what your own plan says there.</p>}
    </div>
  );
}

function FromAddress() {
  return <Head imported={useSearchParams().get("from") === "import"} />;
}

export function FeedbackHead() {
  return (
    <Suspense fallback={<Head />}>
      <FromAddress />
    </Suspense>
  );
}
