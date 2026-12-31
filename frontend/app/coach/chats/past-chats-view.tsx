"use client";

import { useEffect, useState } from "react";
import Link from "@/components/app-link";
import { BigTitle } from "@/components/big-number";
import { ChevronIcon, PencilIcon } from "@/components/icons";
import { LineSection } from "@/components/line-section";
import { PageHeader } from "@/components/page-header";
import { ButtonLink, EmptyState, ErrorState, Skeleton } from "@/components/states";
import { ApiError, getConversations, PAST_CHATS_MAX, type PastChat } from "@/lib/api";
import { isDemo } from "@/lib/demo/mode";
import { REVEAL_UNIT, SENSITIVE } from "@/lib/discreet";
import { chatHref, groupChats, handChat, opensHere } from "@/lib/past-chats";

/** The user's chats, the newest first, by week and month. A row hands its chat to
 *  Coach, which opens it by the rules of its own cache (lib/past-chats.ts). */
export function PastChatsView() {
  const [chats, setChats] = useState<PastChat[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Runs again each time the page shows: a chat may have been written in since.
  useEffect(() => {
    const ctrl = new AbortController();
    getConversations(ctrl.signal)
      .then((list) => {
        if (ctrl.signal.aborted) return;
        setChats(list);
        setError(null);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(e instanceof ApiError ? e : new ApiError("Your chats couldn't be loaded.", 0));
      });
    return () => ctrl.abort();
  }, [attempt]);

  const newest = chats?.[0]?.updated_at ?? "";
  return (
    <div className="mx-auto max-w-content pb-8">
      <PageHeader
        title="Coach"
        titleAs="p"
        back="/coach"
        actions={
          chats && (
            <Link
              href={chatHref(null)}
              onClick={(e) => opensHere(e) && handChat({ id: null, newest })}
              aria-label="New chat"
              title="New chat"
              className="grid size-[44px] shrink-0 place-items-center rounded-md text-ink"
            >
              <PencilIcon size={24} />
            </Link>
          )
        }
      />
      {/* With none, the page says that instead. */}
      {!(chats && !chats.length) && (
        <div className="my-4">
          <BigTitle>Past chats</BigTitle>
        </div>
      )}
      {chats?.length ? (
        <>
          {groupChats(chats).map((group) => (
            <LineSection key={group.label} label={group.label} side className="mb-4">
              <ul className="-mt-3 divide-y divide-line">
                {group.chats.map((chat) => (
                  <li key={chat.conversation_id}>
                    <Link
                      {...REVEAL_UNIT}
                      href={chatHref(chat.conversation_id)}
                      onClick={(e) => opensHere(e) && handChat({ id: chat.conversation_id, newest })}
                      className="flex min-h-14 items-center gap-3 py-2"
                    >
                      {/* With large text the day goes under the title. */}
                      <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3">
                        <span {...SENSITIVE} className="line-clamp-3 min-w-28 flex-1 text-lg leading-6 [overflow-wrap:anywhere]">
                          {chat.title.trim() || "Chat"}
                        </span>{" "}
                        <span className="text-ink-muted">{chat.day}</span>
                      </span>
                      <ChevronIcon size={18} className="shrink-0 text-ink-muted" />
                    </Link>
                  </li>
                ))}
              </ul>
            </LineSection>
          ))}
          {chats.length >= PAST_CHATS_MAX && <p className="text-ink-muted">Your {PAST_CHATS_MAX} newest chats are here.</p>}
        </>
      ) : chats ? (
        <EmptyState as="h1" title="No chats yet" action={<ButtonLink href="/coach">Ask the coach</ButtonLink>}>
          {isDemo() ? "The demo saves nothing, so there are no past chats here." : "What you ask the coach is kept here, so you can go on with it later."}
        </EmptyState>
      ) : error ? (
        <ErrorState
          offline={error.status === null}
          message={error.message}
          onRetry={() => {
            setError(null);
            setAttempt((n) => n + 1);
          }}
        />
      ) : (
        <div role="status" aria-label="Loading your chats" className="divide-y divide-line border-t border-line-strong">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="space-y-2 py-4">
              <Skeleton className="h-5 w-3/4" />
              <Skeleton className="h-4 w-20" />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
