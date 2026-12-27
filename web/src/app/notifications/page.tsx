import { Suspense } from "react";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import { Sparkle } from "@/components/decor";
import { btnGhost, heading, monoTag } from "@/lib/ui";
import { Skeleton } from "@/components/skeleton";
import { SubmitButton } from "@/components/submit-button";
import type { Enums } from "@/lib/database.types";
import { markAllRead } from "./actions";

export const metadata = { title: "Notices | FCSIT Event Hub" };

const look: Record<Enums<"notification_type">, { mark: string; tone: string }> = {
  registered: { mark: "✓", tone: "bg-forest text-amber" },
  accepted: { mark: "✓", tone: "bg-forest text-amber" },
  promoted: { mark: "↑", tone: "bg-forest text-amber" },
  waitlisted: { mark: "…", tone: "bg-amber" },
  applied: { mark: "…", tone: "bg-amber" },
  rejected: { mark: "–", tone: "bg-ink/10" },
  cancelled: { mark: "✗", tone: "bg-ink/10" },
  reminder: { mark: "!", tone: "bg-tangerine" },
  certificate: { mark: "★", tone: "bg-sky" },
};

export default function NotificationsPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <header className="relative overflow-hidden rounded-[var(--radius-bento)] bg-sky p-6 sm:p-8">
        <Sparkle className="absolute top-6 right-8 h-10 w-10 rotate-12 text-paper" />
        <p className={monoTag}>{"// inbox"}</p>
        <h1 className={`${heading} mt-2 text-5xl sm:text-6xl`}>Notices</h1>
        <p className="mt-2 max-w-md text-sm font-semibold">Confirmations, results, waitlist moves and a reminder the day before your event.</p>
      </header>
      <Suspense fallback={<Skeleton variant="list" />}>
        <NoticeList />
      </Suspense>
    </div>
  );
}

async function NoticeList() {
  await requireUser();
  const supabase = await createClient();
  const { data: notices, error } = await supabase
    .from("notifications")
    .select("notification_id, event_id, type, title, body, created_at, read_at")
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) return <p className="text-sm font-semibold text-cherry">Could not load your notices. Try again later.</p>;
  if (!notices.length) {
    return <p className="rounded-[var(--radius-bento)] bg-paper p-8 text-sm text-muted">No notices yet. Register for an event and the confirmation appears here.</p>;
  }

  return (
    <>
      {notices.some((n) => !n.read_at) && (
        <form action={markAllRead} className="flex justify-end">
          <SubmitButton className={btnGhost} pendingLabel="Marking...">Mark all as read</SubmitButton>
        </form>
      )}
      <ul className="space-y-3">
        {notices.map((n) => (
          <li key={n.notification_id}>
            <Link
              href={n.type === "certificate" ? "/history" : `/events/${n.event_id}`}
              className={`flex items-start gap-4 rounded-[var(--radius-bento)] p-5 transition hover:-translate-y-0.5 ${n.read_at ? "bg-paper/60" : "bg-paper ring-2 ring-ink"}`}
            >
              <span aria-hidden className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-display ${look[n.type].tone}`}>
                {look[n.type].mark}
              </span>
              <span className="min-w-0">
                <span className="block font-bold">
                  {n.title}
                  {!n.read_at && <span className="sr-only"> (unread)</span>}
                </span>
                <span className="mt-0.5 block text-sm break-words">{n.body}</span>
                <span className="mt-1 block font-mono text-[11px] text-muted">{formatDateTime(n.created_at)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
