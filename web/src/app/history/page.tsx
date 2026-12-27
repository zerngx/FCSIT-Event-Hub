import { Suspense } from "react";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime, isInFuture } from "@/lib/format";
import { Sparkle } from "@/components/decor";
import { btnForest, heading, monoTag } from "@/lib/ui";
import { Skeleton } from "@/components/skeleton";
import { StatusBadge } from "../events/status-badge";

export const metadata = { title: "My history | FCSIT Event Hub" };

export default function HistoryPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <header className="relative overflow-hidden rounded-[var(--radius-bento)] bg-forest p-6 text-cream sm:p-8">
        <Sparkle className="absolute top-6 right-8 h-10 w-10 rotate-12 text-amber" />
        <p className={`${monoTag} text-amber`}>{"// been there"}</p>
        <h1 className={`${heading} mt-2 text-5xl text-amber sm:text-6xl`}>My history</h1>
        <p className="mt-2 max-w-md text-sm text-cream/80">Every event you joined, whether you attended, and your certificates.</p>
      </header>
      <Suspense fallback={<Skeleton variant="list" />}>
        <History />
      </Suspense>
    </div>
  );
}

async function History() {
  const user = await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("registrations")
    .select(
      "registration_id, status, events!inner(event_id, title, venue, start_at, end_at, certificates_released_at), tickets(attendance(checked_in_at))",
    )
    .eq("student_id", user.id);

  if (error) return <p className="text-sm font-semibold text-cherry">Could not load your history. Try again later.</p>;

  const rows = data.map((r) => ({
    id: r.registration_id,
    status: r.status,
    event: r.events,
    checkedInAt: r.tickets?.attendance?.checked_in_at ?? null,
  }));
  // Upcoming: soonest first. Past: latest first, including anything cancelled.
  const upcoming = rows
    .filter((r) => isInFuture(r.event.end_at) && r.status !== "cancelled" && r.status !== "rejected")
    .sort((a, b) => a.event.start_at.localeCompare(b.event.start_at));
  const past = rows.filter((r) => !upcoming.includes(r)).sort((a, b) => b.event.start_at.localeCompare(a.event.start_at));
  const attended = rows.filter((r) => r.checkedInAt).length;

  if (!rows.length) {
    return (
      <p className="rounded-[var(--radius-bento)] bg-paper p-8 text-sm text-muted">
        You have not joined any events yet. <Link href="/events" className="font-bold text-ink underline">Browse events</Link>
      </p>
    );
  }

  return (
    <>
      <p className={`${monoTag} rounded-full bg-paper px-4 py-3 text-muted`}>
        {`// ${attended} attended · ${upcoming.length} coming up`}
      </p>
      {upcoming.length > 0 && <Section title="Coming up" rows={upcoming} />}
      {past.length > 0 && <Section title="Past" rows={past} />}
    </>
  );
}

type Row = {
  id: string;
  status: React.ComponentProps<typeof StatusBadge>["status"];
  event: { event_id: string; title: string; venue: string | null; start_at: string; end_at: string; certificates_released_at: string | null };
  checkedInAt: string | null;
};

function Section({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <section aria-label={title} className="rounded-[var(--radius-bento)] bg-paper p-6 sm:p-8">
      <h2 className={`${heading} text-3xl`}>{title}</h2>
      <ul className="mt-3 divide-y-2 divide-sage">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="min-w-0">
              <Link href={`/events/${r.event.event_id}`} className="font-bold break-words underline-offset-4 hover:underline">
                {r.event.title}
              </Link>
              <p className="text-sm text-muted">
                {formatDateTime(r.event.start_at)} · {r.event.venue ?? "Venue to be announced"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Outcome row={r} />
              {r.checkedInAt && r.event.certificates_released_at && (
                <a href={`/events/${r.event.event_id}/certificate.pdf`} className={btnForest}>
                  Certificate
                </a>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Outcome({ row }: { row: Row }) {
  const confirmed = row.status === "registered" || row.status === "accepted";
  if (row.checkedInAt) return <span className="rounded-full bg-forest-soft px-3 py-1 font-mono text-xs text-forest">✓ attended</span>;
  if (confirmed && !isInFuture(row.event.end_at)) return <span className="rounded-full bg-tangerine/25 px-3 py-1 font-mono text-xs">absent</span>;
  if (row.status === "cancelled") return <span className="rounded-full bg-ink/10 px-3 py-1 font-mono text-xs">cancelled</span>;
  return <StatusBadge status={row.status} />;
}
