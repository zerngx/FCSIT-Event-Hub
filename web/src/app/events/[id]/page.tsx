import { Suspense } from "react";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { Enums } from "@/lib/database.types";
import { formatDateTime, formatTime, isInFuture, isNowBetween } from "@/lib/format";
import { applyToEvent, cancelRegistration, registerForEvent } from "../actions";
import { StatusBadge } from "../status-badge";
import { RegisterButton } from "./register-button";
import { CancelButton } from "./cancel-button";
import { ApplyForm } from "./apply-form";
import { TicketQr } from "./ticket-qr";
import { Sparkle } from "@/components/decor";
import { btnForest, heading, monoTag } from "@/lib/ui";
import { Skeleton } from "@/components/skeleton";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function EventPage(props: PageProps<"/events/[id]">) {
  return (
    <div className="space-y-4">
      <Link href="/events" className={`${monoTag} inline-flex rounded-full bg-paper px-3 py-1.5 hover:bg-amber`}>
        &larr; all events
      </Link>
      <Suspense fallback={<Skeleton variant="detail" />}>
        <EventDetail params={props.params} />
      </Suspense>
    </div>
  );
}

async function EventDetail({ params }: { params: PageProps<"/events/[id]">["params"] }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  const user = await requireUser();
  const supabase = await createClient();

  const [{ data: event }, { data: registration }, { data: seatsLeft }, { data: ticket }, { data: criteria }] = await Promise.all([
    supabase
      .from("events")
      .select("event_id, title, description, venue, start_at, end_at, capacity, mode, reg_open_at, reg_close_at, cancel_deadline, status, poster_url, certificates_released_at")
      .eq("event_id", id)
      .maybeSingle(),
    supabase
      .from("registrations")
      .select("status, waitlist_position")
      .eq("event_id", id)
      .eq("student_id", user.id)
      .maybeSingle(),
    supabase.rpc("seats_left", { p_event_id: id }),
    // The ticket secret is never selectable by the browser role, only these columns.
    supabase
      .from("tickets")
      .select("ticket_id, status, registrations!inner(event_id, student_id)")
      .eq("registrations.event_id", id)
      .eq("registrations.student_id", user.id)
      .maybeSingle(),
    supabase.rpc("event_criteria_public", { p_event_id: id }),
  ]);

  // A closed event leaves the list, but anyone who joined it keeps this page for their ticket and certificate.
  if (!event || !(event.status === "published" || (event.status === "closed" && registration))) notFound();

  const regOpen = event.status === "published" && isNowBetween(event.reg_open_at, event.reg_close_at);
  const regNotYetOpen = event.status === "published" && isInFuture(event.reg_open_at);
  const active = registration && registration.status !== "cancelled" ? registration : null;
  const ended = !isInFuture(event.end_at);
  const attended = ticket?.status === "used";
  const confirmed = active?.status === "registered" || active?.status === "accepted";
  const cancelBy = event.cancel_deadline ?? event.start_at;
  const canCancel =
    !!active && active.status !== "rejected" && !attended && isInFuture(cancelBy);

  const message = active ? statusMessage(active, { ended, attended }) : null;

  return (
    <article className="grid grid-cols-1 gap-5 *:min-w-0 lg:grid-cols-[1.4fr_1fr]">
      <div className="relative overflow-hidden rounded-[var(--radius-bento)] bg-amber p-6 sm:p-8">
        {!event.poster_url && <Sparkle className="absolute top-6 right-6 h-10 w-10 rotate-12 text-paper" />}
        <div className="flex flex-wrap items-center gap-2">
          <span className={`${monoTag} rounded-full bg-ink px-3 py-1 text-cream`}>
            {event.mode === "open" ? "open registration" : "application"}
          </span>
          <StatusBadge status={active?.status} />
        </div>
        <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h1 className={`${heading} mt-5 text-4xl break-words ${event.poster_url ? "sm:text-5xl" : "sm:text-6xl"}`}>{event.title}</h1>
            <p className="mt-4 text-base font-bold">
              {formatDateTime(event.start_at)} to {formatTime(event.end_at)}
            </p>
            <p className="text-sm font-semibold">{event.venue ?? "Venue to be announced"}</p>
          </div>
          {event.poster_url && <Poster src={event.poster_url} title={event.title} />}
        </div>
        {event.description && <p className="mt-5 max-w-prose whitespace-pre-line text-sm leading-6">{event.description}</p>}

        <dl className="mt-8 grid grid-cols-3 gap-3">
          {[
            ["seats left", `${seatsLeft ?? "-"}`, `of ${event.capacity}`],
            ["closes", formatTime(event.reg_close_at), formatDateTime(event.reg_close_at).split(",").slice(0, 2).join(",")],
            ["entry", "Free", "student event"],
          ].map(([k, v, sub]) => (
            <div key={k} className="rounded-3xl bg-paper/80 p-3 sm:p-4">
              <dt className={`${monoTag} text-muted`}>{k}</dt>
              <dd className="mt-1 font-display text-2xl leading-none">{v}</dd>
              <dd className="mt-1 text-[11px] text-muted">{sub}</dd>
            </div>
          ))}
        </dl>
      </div>

      <section aria-label="Registration" className="flex flex-col items-center justify-center gap-4 rounded-[var(--radius-bento)] bg-paper p-6 text-center sm:p-8">
        <p className={`${monoTag} text-muted`}>{"// your spot"}</p>
        {user.role === "student" && !user.matricNo && (
          <Link href="/profile" className="rounded-2xl bg-amber px-4 py-2 text-xs font-bold hover:bg-amber-deep">
            Add your matric number so organisers can verify you at the door &rarr;
          </Link>
        )}
        {message ? (
          <p className="max-w-xs font-display text-xl uppercase leading-tight">{message}</p>
        ) : user.role !== "student" ? (
          <p className="text-sm text-muted">Only student accounts can register for events.</p>
        ) : !regOpen ? (
          <p className="max-w-xs font-display text-xl uppercase leading-tight">
            {regNotYetOpen ? `Registration opens ${formatDateTime(event.reg_open_at)}` : "Registration is closed"}
          </p>
        ) : event.mode === "application" ? (
          <>
            <p className="font-display text-2xl uppercase leading-tight">Apply with your resume</p>
            <ApplyForm action={applyToEvent.bind(null, event.event_id)} criteria={(criteria ?? []).map((c) => c.label)} />
          </>
        ) : (
          <>
            <p className="font-display text-2xl uppercase leading-tight">{seatsLeft === 0 ? "Event is full" : "Grab a seat"}</p>
            {seatsLeft === 0 && (
              <p className="max-w-xs text-sm text-muted">Join the waitlist and you move in automatically if someone cancels.</p>
            )}
            <RegisterButton action={registerForEvent.bind(null, event.event_id)} full={seatsLeft === 0} />
          </>
        )}
        {ticket?.status === "active" && confirmed && !ended && <TicketQr ticketId={ticket.ticket_id} />}
        {confirmed &&
          attended &&
          ended &&
          (event.certificates_released_at ? (
            <a href={`/events/${event.event_id}/certificate.pdf`} className={btnForest}>
              Download certificate
            </a>
          ) : (
            <p className="max-w-xs text-sm text-muted">Your certificate appears here once the organiser generates it.</p>
          ))}
        {canCancel && (
          <div className="mt-2 flex flex-col items-center gap-1">
            <CancelButton
              action={cancelRegistration.bind(null, event.event_id)}
              label={active?.status === "waitlisted" ? "Leave the waitlist" : active?.status === "pending" ? "Withdraw application" : "Cancel my registration"}
            />
            <p className="text-[11px] text-muted">You can cancel until {formatDateTime(cancelBy)}.</p>
          </div>
        )}
      </section>
    </article>
  );
}

function statusMessage(
  reg: { status: Enums<"registration_status">; waitlist_position: number | null },
  { ended, attended }: { ended: boolean; attended: boolean },
): string | null {
  const confirmed = reg.status === "registered" || reg.status === "accepted";
  if (reg.status === "rejected") return "You were not selected for this event.";
  if (confirmed && attended) return ended ? "Thanks for coming!" : "You're checked in. Enjoy the event!";
  if (ended) return confirmed ? "This event has ended. You were not checked in." : "This event has ended.";
  switch (reg.status) {
    case "registered":
      return "You're in! Show this QR to the organiser at the door.";
    case "accepted":
      return "Accepted! Show this QR to the organiser at the door.";
    case "waitlisted":
      return `You're on the waitlist${reg.waitlist_position ? ` (#${reg.waitlist_position})` : ""}. If a seat opens you move in automatically and your QR ticket appears here.`;
    case "pending":
      return "Application received. The organiser will review it and your result appears here.";
    default:
      return null;
  }
}

// Tilted poster tile: straightens and zooms on hover with a colour glow behind; opens the full poster.
function Poster({ src, title }: { src: string; title: string }) {
  return (
    <a
      href={src}
      target="_blank"
      rel="noopener"
      className="group relative mx-auto block w-44 shrink-0 sm:mx-0 sm:mt-2 sm:w-52"
    >
      <span
        aria-hidden
        className="pointer-events-none absolute -inset-3 rounded-[2rem] bg-linear-to-br from-tangerine via-paper to-sky opacity-50 blur-xl transition duration-500 group-hover:-inset-5 group-hover:opacity-100"
      />
      <span className="relative block aspect-[4/5] rotate-3 overflow-hidden rounded-3xl bg-ink shadow-xl ring-4 ring-paper transition duration-500 ease-out group-hover:rotate-0 group-hover:shadow-2xl motion-safe:group-hover:-translate-y-1 motion-safe:group-hover:scale-105">
        <Image
          src={src}
          alt={`Poster for ${title}`}
          fill
          sizes="(min-width: 640px) 208px, 176px"
          className="object-cover transition duration-500 motion-safe:group-hover:scale-105"
        />
        <span className={`${monoTag} absolute inset-x-0 bottom-0 bg-linear-to-t from-ink/90 to-transparent px-3 pt-8 pb-2.5 text-cream opacity-0 transition duration-300 group-hover:opacity-100`}>
          view poster &nearr;
        </span>
      </span>
    </a>
  );
}
