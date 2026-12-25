"use client";

import { useEffect, useState } from "react";
import { BigTitle } from "@/components/big-number";
import { ProfileForm } from "@/components/profile-form";
import { PageHeader } from "@/components/page-header";
import { ErrorState, Skeleton } from "@/components/states";
import { ApiError, getProfile, saveProfile, type TrainingProfile } from "@/lib/api";

type Load =
  | { kind: "loading" }
  | { kind: "error"; message: string; offline: boolean }
  | { kind: "ready"; profile: TrainingProfile };

function failed(e: unknown): Load {
  const err = e instanceof ApiError ? e : new ApiError(String(e), 0);
  return { kind: "error", message: err.message, offline: err.status === null };
}

/** The line is new at the end of the page: clear of the menu, also on a low phone. */
const intoView = (line: HTMLElement | null) => line?.scrollIntoView?.({ block: "nearest" });

/** Edit the training profile (#137). Saving here also counts as the
 *  first-login step done, so it isn't shown again on Today. */
export function ProfileView() {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [saved, setSaved] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    getProfile(ctrl.signal)
      .then((profile) => setLoad({ kind: "ready", profile }))
      .catch((e) => {
        if (!ctrl.signal.aborted) setLoad(failed(e));
      });
    return () => ctrl.abort();
  }, [attempt]);

  return (
    <div className="mx-auto max-w-content pb-12">
      <PageHeader title="Training profile" back="/you" />
      <div className="mt-3 mb-6">
        <BigTitle as="p">What the coach plans from</BigTitle>
        <p className="mt-2 text-lg text-ink-muted">The coach asks less when it knows more.</p>
      </div>
      {load.kind === "loading" && (
        <div className="space-y-4" aria-label="Loading your profile">
          <Skeleton className="h-20" />
          <Skeleton className="h-14 w-48" />
          <Skeleton className="h-12" />
          <Skeleton className="h-14" />
        </div>
      )}
      {load.kind === "error" && (
        <ErrorState offline={load.offline} message={load.message} onRetry={() => setAttempt((n) => n + 1)} />
      )}
      {load.kind === "ready" && (
        <>
          <ProfileForm
            initial={load.profile}
            onSave={async (changes) => {
              setSaved(false);
              const profile = await saveProfile({ ...changes, onboarding: "done" });
              setLoad({ kind: "ready", profile });
              setSaved(true);
            }}
          />
          {saved && (
            <p ref={intoView} role="status" className="mt-3 text-ink">
              Saved. The coach uses it from your next message.
            </p>
          )}
        </>
      )}
    </div>
  );
}
