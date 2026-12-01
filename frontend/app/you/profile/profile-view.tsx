"use client";

import { useEffect, useState } from "react";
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
      <p className="mt-2 mb-6 text-ink-muted">
        What the coach knows about you. Everything is optional, and the coach asks less when it knows more.
      </p>
      {load.kind === "loading" && (
        <div className="space-y-4" aria-label="Loading your profile">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-11 w-48" />
          <Skeleton className="h-11" />
          <Skeleton className="h-12" />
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
            <p role="status" className="mt-3 text-sm text-accent">
              Saved. The coach uses it from your next message.
            </p>
          )}
        </>
      )}
    </div>
  );
}
