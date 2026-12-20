import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireOrganiser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import { decideApplicant } from "../../../actions";
import { btnForest, btnGhost, heading, monoTag } from "@/lib/ui";
import { Skeleton } from "@/components/skeleton";
import { SubmitButton } from "@/components/submit-button";
import type { Enums } from "@/lib/database.types";

export const metadata = { title: "Applicants | FCSIT Event Hub" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const OUTCOME: Record<Enums<"screening_outcome">, { text: string; tone: string }> = {
  eligible: { text: "Meets all required", tone: "bg-forest text-amber" },
  needs_review: { text: "Needs review", tone: "bg-amber text-ink" },
  not_eligible: { text: "Misses a requirement", tone: "bg-cherry/15 text-cherry" },
};

export default function ApplicantsPage(props: PageProps<"/organiser/events/[id]/applicants">) {
  return (
    <div className="space-y-4">
      <Suspense fallback={<Skeleton variant="detail" />}>
        <Applicants params={props.params} />
      </Suspense>
    </div>
  );
}

async function Applicants({ params }: { params: PageProps<"/organiser/events/[id]/applicants">["params"] }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const user = await requireOrganiser();
  const supabase = await createClient();

  const { data: event } = await supabase
    .from("events")
    .select("event_id, title, capacity, mode")
    .eq("event_id", id)
    .eq("organiser_id", user.id)
    .maybeSingle();
  if (!event || event.mode !== "application") notFound();

  const [{ data: rows }, { data: seatsLeft }] = await Promise.all([
    supabase.rpc("event_applicants", { p_event_id: id }),
    supabase.rpc("seats_left", { p_event_id: id }),
  ]);
  const applicants = rows ?? [];
  const pending = applicants.filter((a) => a.status === "pending");
  const decided = applicants.filter((a) => a.status !== "pending");

  // Short-lived links to the private resumes, valid for 10 minutes.
  const paths = applicants.map((a) => a.resume_url).filter((p): p is string => !!p);
  const { data: signed } = paths.length
    ? await supabase.storage.from("resumes").createSignedUrls(paths, 600)
    : { data: [] };
  const resumeLink = new Map(
    (signed ?? []).flatMap((s) => (s.path && s.signedUrl ? [[s.path, s.signedUrl] as const] : [])),
  );

  return (
    <>
      <Link href={`/organiser/events/${event.event_id}`} className={`${monoTag} inline-flex rounded-full bg-paper px-3 py-1.5 hover:bg-amber`}>
        &larr; {event.title}
      </Link>
      <header className="rounded-[var(--radius-bento)] bg-amber p-6 sm:p-8">
        <p className={monoTag}>{"// review applicants"}</p>
        <h1 className={`${heading} mt-2 text-5xl`}>Applicants</h1>
        <p className="mt-3 max-w-prose text-sm">
          Ranked by how well each resume matches your criteria. The ranking only explains; you decide. Accepted
          applicants get a QR ticket while seats last ({seatsLeft ?? "?"} of {event.capacity} left), then join the waitlist.
        </p>
        <Link href={`/organiser/events/${event.event_id}/edit`} className={`${btnGhost} mt-4`}>
          Change criteria
        </Link>
      </header>

      <section aria-label="Waiting for a decision" className="space-y-3">
        <h2 className={`${heading} text-3xl`}>Waiting ({pending.length})</h2>
        {pending.length === 0 && <p className="rounded-3xl bg-paper p-5 text-sm text-muted">No applications waiting.</p>}
        {pending.map((a, i) => (
          <article key={a.registration_id} className="rounded-[var(--radius-bento)] bg-paper p-5 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className={`${monoTag} text-muted`}>#{i + 1} · applied {formatDateTime(a.submitted_at)}</p>
                <h3 className="mt-1 text-xl font-bold">{a.full_name || "Unnamed student"}</h3>
                <p className="text-sm text-muted">
                  {a.matric_no ?? "no matric no."} · {a.programme ?? "programme not set"} · {a.year_of_study ? `Year ${a.year_of_study}` : "year not set"}
                  {a.cgpa !== null ? ` · CGPA ${Number(a.cgpa).toFixed(2)}` : ""}
                </p>
              </div>
              {a.screening_outcome && (
                <span className={`rounded-full px-3 py-1 font-mono text-[11px] font-bold uppercase ${OUTCOME[a.screening_outcome].tone}`}>
                  {OUTCOME[a.screening_outcome].text}
                </span>
              )}
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Reasons title="Matched" items={a.matched_criteria} tone="text-forest" mark="✓" />
              <Reasons title="Missing or unclear" items={a.missing_criteria} tone="text-cherry" mark="✗" />
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              {a.resume_url && resumeLink.get(a.resume_url) && (
                <a href={resumeLink.get(a.resume_url)} target="_blank" rel="noreferrer" className={btnGhost}>
                  Open resume
                </a>
              )}
              <form action={decideApplicant.bind(null, event.event_id, a.registration_id, true)}>
                <SubmitButton className={btnForest} pendingLabel="Accepting...">Accept</SubmitButton>
              </form>
              <form action={decideApplicant.bind(null, event.event_id, a.registration_id, false)}>
                <SubmitButton className={btnGhost} pendingLabel="Rejecting...">Reject</SubmitButton>
              </form>
            </div>
          </article>
        ))}
      </section>

      {decided.length > 0 && (
        <section aria-label="Decided" className="rounded-[var(--radius-bento)] bg-paper p-6 sm:p-8">
          <h2 className={`${heading} text-3xl`}>Decided ({decided.length})</h2>
          <ul className="mt-4 divide-y-2 divide-sage text-sm">
            {decided.map((a) => (
              <li key={a.registration_id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <span className="font-semibold">{a.full_name || "Unnamed student"}</span>
                <span className="capitalize">
                  {a.status === "waitlisted" && a.waitlist_position ? `accepted, waitlist #${a.waitlist_position}` : a.status}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Reasons({ title, items, tone, mark }: { title: string; items: string[]; tone: string; mark: string }) {
  return (
    <div className="rounded-2xl bg-cream p-3">
      <p className={`${monoTag} text-muted`}>{title}</p>
      {items.length === 0 ? (
        <p className="mt-1 text-sm text-muted">-</p>
      ) : (
        <ul className="mt-1 space-y-0.5 text-sm">
          {items.map((t) => (
            <li key={t}>
              <span className={`font-bold ${tone}`}>{mark}</span> {t}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
