import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import { PixelQr, Sparkle } from "@/components/decor";
import { btnDark, btnGhost, heading, input, monoTag } from "@/lib/ui";
import { StatusBadge } from "./status-badge";
import { requestOrganiserAccess } from "../organiser/actions";
import type { Enums } from "@/lib/database.types";
import { Skeleton } from "@/components/skeleton";
import { SubmitButton } from "@/components/submit-button";

export const metadata = { title: "Events | FCSIT Event Hub" };

const tones = ["bg-amber", "bg-sky", "bg-tangerine", "bg-forest-soft"];

export default function EventsPage(props: PageProps<"/events">) {
  return (
    <div className="space-y-5">
      <header className="relative overflow-hidden rounded-[var(--radius-bento)] bg-ink p-6 text-cream sm:p-8">
        <Sparkle className="absolute top-6 right-8 h-10 w-10 rotate-12 text-amber" />
        <p className={`${monoTag} text-amber`}>{"// what's on"}</p>
        <h1 className={`${heading} mt-2 text-5xl sm:text-6xl`}>Upcoming events</h1>
        <p className="mt-2 max-w-md text-sm text-cream/80">Every published FCSIT event, in one place. Tap a card to see seats and register.</p>
      </header>
      <Suspense fallback={<Skeleton variant="cards" />}>
        <EventList searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

async function EventList({ searchParams }: { searchParams: PageProps<"/events">["searchParams"] }) {
  const user = await requireUser();
  const { q: rawQ, type } = await searchParams;
  const q = (typeof rawQ === "string" ? rawQ : "").trim().slice(0, 100);
  const mode = type === "open" || type === "application" ? type : undefined;
  const supabase = await createClient();

  const [{ data: events, error }, { data: mine }] = await Promise.all([
    supabase.rpc("search_events", { p_query: q, p_mode: mode }),
    supabase.from("registrations").select("event_id, status").eq("student_id", user.id),
  ]);

  if (error) return <p className="text-sm font-semibold text-cherry">Could not load events. Try again later.</p>;

  const statusByEvent = new Map((mine ?? []).map((r) => [r.event_id, r.status]));

  return (
    <>
      <OrganiserCta role={user.role} status={user.organiserStatus} />
      {/* Remounted when the search changes, so the fields always match the results shown. */}
      <form key={`${q}|${mode ?? ""}`} role="search" className="flex flex-wrap gap-2 rounded-[1.75rem] bg-paper p-1.5">
        <input
          name="q"
          type="search"
          defaultValue={q}
          maxLength={100}
          placeholder="Search title, venue or topic"
          aria-label="Search events"
          className={`${input} !w-auto min-w-0 flex-[1_1_12rem] !rounded-full !border-0 !bg-transparent`}
        />
        <select name="type" defaultValue={mode ?? ""} aria-label="Registration type" className="min-w-0 flex-1 rounded-full bg-cream px-4 py-2 text-sm font-semibold sm:flex-none">
          <option value="">All types</option>
          <option value="open">Open registration</option>
          <option value="application">Application</option>
        </select>
        <button className={btnDark}>Search</button>
      </form>
      {(q || mode) && (
        <p className="px-2 text-sm font-semibold" role="status">
          {events.length} {events.length === 1 ? "event" : "events"} found{q && <> for &ldquo;{q}&rdquo;</>}.{" "}
          <Link href="/events" className="underline underline-offset-4">
            Clear search
          </Link>
        </p>
      )}
      {!events.length ? (
        <p className="rounded-[var(--radius-bento)] bg-paper p-8 text-sm text-muted">
          {q || mode ? "No events match. Try a shorter word or another type." : "No upcoming events yet. Check back soon."}
        </p>
      ) : (
        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {events.map((e, i) => {
            const poster = e.poster_url;
            return (
              <li key={e.event_id} className="group relative">
                {poster && (
                  // Colour glow behind the card, lit on hover.
                  <div
                    aria-hidden
                    className="pointer-events-none absolute -inset-2 rounded-[calc(var(--radius-bento)+0.5rem)] bg-linear-to-br from-amber via-tangerine to-sky opacity-0 blur-xl transition duration-500 group-hover:opacity-90 group-hover:blur-2xl"
                  />
                )}
                <Link
                  href={`/events/${e.event_id}`}
                  className={`relative flex h-full flex-col overflow-hidden rounded-[var(--radius-bento)] p-6 transition duration-300 group-hover:-translate-y-1.5 group-hover:rotate-[-0.6deg] group-hover:shadow-2xl ${tones[i % tones.length]}`}
                >
                  {poster && (
                    <>
                      {/* Poster is the cover; it zooms in slightly on hover. */}
                      <Image
                        src={poster}
                        alt=""
                        fill
                        sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                        className="object-cover transition duration-500 ease-out motion-safe:group-hover:scale-108"
                      />
                      {/* Dark fade from the bottom keeps the date and seats readable; it deepens on hover. */}
                      <div
                        aria-hidden
                        className="absolute inset-0 bg-linear-to-t from-ink/90 via-ink/20 via-40% to-transparent transition duration-500 group-hover:from-ink group-hover:via-ink/35"
                      />
                    </>
                  )}
                  <div className="relative flex items-start justify-between gap-2">
                    <span className={`${monoTag} rounded-full bg-paper/80 px-2.5 py-1`}>
                      {e.mode === "open" ? "open" : "apply"}
                    </span>
                    <StatusBadge status={statusByEvent.get(e.event_id)} />
                  </div>
                  {poster ? (
                    // The poster already shows the title, so it is kept for screen readers only.
                    <h2 className="sr-only">{e.title}</h2>
                  ) : (
                    <div>
                      <h2 className={`${heading} mt-6 text-3xl`}>{e.title}</h2>
                      <p className="mt-3 text-sm font-semibold">{formatDateTime(e.start_at)}</p>
                      <p className="text-sm">{e.venue ?? "Venue to be announced"}</p>
                    </div>
                  )}
                  <div className={`relative mt-auto flex items-end justify-between gap-3 pt-6 ${poster ? "min-h-56 text-cream" : ""}`}>
                    <div>
                      {poster && (
                        <>
                          <p className="text-sm font-semibold">{formatDateTime(e.start_at)}</p>
                          <p className="mb-1 text-sm text-cream/80">{e.venue ?? "Venue to be announced"}</p>
                        </>
                      )}
                      <p className="font-mono text-xs">
                        <span className="font-display text-2xl">{e.seats_left}</span> of {e.capacity} seats left
                      </p>
                    </div>
                    <span className="rounded-xl bg-paper p-1.5 transition group-hover:rotate-6">
                      <PixelQr seed={e.event_id} className="h-10 w-10" />
                    </span>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function OrganiserCta({ role, status }: { role: Enums<"user_role">; status: Enums<"organiser_status"> }) {
  if (role !== "student") return null;
  if (status === "pending") {
    return (
      <p className={`${monoTag} rounded-full bg-paper px-4 py-3 text-muted`}>
        {"// organiser request pending admin approval"}
      </p>
    );
  }
  return (
    <form action={requestOrganiserAccess} className="flex flex-wrap items-center justify-between gap-3 rounded-full bg-paper py-2 pr-2 pl-5 text-sm">
      <span className="font-semibold">
        {status === "rejected" ? "Your last organiser request was declined." : "Running a society event?"}
      </span>
      <SubmitButton className={btnGhost} pendingLabel="Sending...">Request organiser access</SubmitButton>
    </form>
  );
}
