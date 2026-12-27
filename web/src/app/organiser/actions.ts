"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireOrganiser, requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { Enums } from "@/lib/database.types";
import { PROGRAMMES } from "@/lib/programmes";

export type EventFormState = { error?: string } | undefined;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// <input type="datetime-local"> has no zone; the faculty is in Malaysia (UTC+8, no daylight saving).
function malaysiaTimeToIso(value: FormDataEntryValue | null): string | null {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const date = new Date(`${text}:00+08:00`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

type EventValues = {
  title: string;
  description: string;
  venue: string | null;
  capacity: number;
  mode: "open" | "application";
  start_at: string;
  end_at: string;
  reg_open_at: string | null; // null = keep the current value, or now for a new event
  reg_close_at: string;
  cancel_deadline: string;
  checkin_open_at: string;
  checkin_close_at: string;
};

// Shared by create and edit so both enforce the same rules.
function parseEventForm(formData: FormData): { error: string } | { values: EventValues } {
  const title = String(formData.get("title") ?? "").trim();
  const capacity = Number(formData.get("capacity"));
  const startAt = malaysiaTimeToIso(formData.get("start_at"));
  const endAt = malaysiaTimeToIso(formData.get("end_at"));
  const regCloseAt = malaysiaTimeToIso(formData.get("reg_close_at"));
  const regOpenAt = malaysiaTimeToIso(formData.get("reg_open_at"));
  const cancelDeadline = malaysiaTimeToIso(formData.get("cancel_deadline"));

  if (!title) return { error: "Enter a title." };
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 9999) return { error: "Capacity must be between 1 and 9999." };
  if (!startAt || !endAt || !regCloseAt) return { error: "Fill in the start, end and registration closing times." };
  if (Date.parse(endAt) <= Date.parse(startAt)) return { error: "The event must end after it starts." };
  if (Date.parse(regCloseAt) > Date.parse(startAt)) return { error: "Registration must close before the event starts." };
  if (regOpenAt && Date.parse(regOpenAt) >= Date.parse(regCloseAt)) return { error: "Registration must open before it closes." };
  if (cancelDeadline && Date.parse(cancelDeadline) > Date.parse(startAt)) {
    return { error: "The cancellation deadline cannot be after the event starts." };
  }

  return {
    values: {
      title,
      description: String(formData.get("description") ?? "").trim(),
      venue: String(formData.get("venue") ?? "").trim() || null,
      capacity,
      mode: formData.get("mode") === "application" ? "application" : "open",
      start_at: startAt,
      end_at: endAt,
      reg_open_at: regOpenAt,
      reg_close_at: regCloseAt,
      // Left empty, students may cancel up to the start, so a freed seat can still go to the waitlist.
      cancel_deadline: cancelDeadline ?? startAt,
      // Check-in opens 30 minutes before the start and closes when the event ends.
      checkin_open_at: new Date(Date.parse(startAt) - 30 * 60_000).toISOString(),
      checkin_close_at: endAt,
    },
  };
}

type CriterionRow = { criterion_type: Enums<"criterion_type">; expected_value: string; is_required: boolean };

function splitSkills(value: FormDataEntryValue | null): string[] {
  const seen = new Set<string>();
  return String(value ?? "")
    .split(",")
    .map((s) => s.trim().replace(/\s+/g, " "))
    .filter((s) => s && s.length <= 50 && !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase()));
}

// Screening criteria for application events. Required skills, CGPA, programme and year decide the
// outcome; nice-to-have skills only raise the applicant's rank.
function parseCriteria(formData: FormData): { error: string } | { rows: CriterionRow[] } {
  const rows: CriterionRow[] = [];
  const required = splitSkills(formData.get("required_skills"));
  const optional = splitSkills(formData.get("optional_skills")).filter(
    (s) => !required.some((r) => r.toLowerCase() === s.toLowerCase()),
  );
  if (required.length + optional.length > 20) return { error: "Use at most 20 skills." };
  required.forEach((s) => rows.push({ criterion_type: "skill", expected_value: s, is_required: true }));
  optional.forEach((s) => rows.push({ criterion_type: "skill", expected_value: s, is_required: false }));

  const cgpaText = String(formData.get("min_cgpa") ?? "").trim();
  if (cgpaText) {
    const cgpa = Number(cgpaText);
    if (!Number.isFinite(cgpa) || cgpa < 0 || cgpa > 4) return { error: "Minimum CGPA must be between 0.00 and 4.00." };
    rows.push({ criterion_type: "cgpa", expected_value: cgpa.toFixed(2), is_required: true });
  }

  const year = Number(formData.get("min_year") || 0);
  if (year) {
    if (!Number.isInteger(year) || year < 1 || year > 6) return { error: "Choose a valid minimum year." };
    rows.push({ criterion_type: "year", expected_value: String(year), is_required: true });
  }

  for (const p of formData.getAll("programmes").map(String)) {
    if (!(PROGRAMMES as readonly string[]).includes(p)) return { error: "Choose programmes from the list." };
    rows.push({ criterion_type: "programme", expected_value: p, is_required: true });
  }
  return { rows };
}

// Replaces the event's criteria, then re-screens anyone still waiting for a decision.
async function saveCriteria(supabase: Awaited<ReturnType<typeof createClient>>, eventId: string, rows: CriterionRow[]) {
  const { error: delError } = await supabase.from("screening_criteria").delete().eq("event_id", eventId);
  if (delError) return false;
  if (rows.length > 0) {
    const { error } = await supabase.from("screening_criteria").insert(rows.map((r) => ({ ...r, event_id: eventId })));
    if (error) return false;
  }
  await supabase.rpc("rescreen_event", { p_event_id: eventId });
  return true;
}

export async function createEvent(_prev: EventFormState, formData: FormData): Promise<EventFormState> {
  const user = await requireOrganiser();
  const parsed = parseEventForm(formData);
  if ("error" in parsed) return parsed;
  if (Date.parse(parsed.values.reg_close_at) <= Date.now()) return { error: "Registration must close in the future." };
  const criteria = parsed.values.mode === "application" ? parseCriteria(formData) : { rows: [] };
  if ("error" in criteria) return criteria;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("events")
    .insert({
      organiser_id: user.id,
      ...parsed.values,
      reg_open_at: parsed.values.reg_open_at ?? new Date().toISOString(),
      status: "draft",
    })
    .select("event_id")
    .single();
  if (error) return { error: error.message };
  if (!(await saveCriteria(supabase, data.event_id, criteria.rows))) {
    return { error: "The event was saved as a draft, but the screening criteria were not. Edit the event to add them." };
  }

  redirect(`/organiser/events/${data.event_id}`);
}

// Bound to an event id in the page: updateEvent.bind(null, id).
export async function updateEvent(eventId: string, _prev: EventFormState, formData: FormData): Promise<EventFormState> {
  if (!UUID.test(eventId)) return { error: "Unknown event." };
  const user = await requireOrganiser();
  const parsed = parseEventForm(formData);
  if ("error" in parsed) return parsed;
  const v = parsed.values;
  const criteria = v.mode === "application" ? parseCriteria(formData) : { rows: [] };
  if ("error" in criteria) return criteria;

  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("events")
    .select("mode, reg_open_at")
    .eq("event_id", eventId)
    .eq("organiser_id", user.id)
    .maybeSingle();
  if (!existing) return { error: "Event not found." };

  // Guard rules that protect people who already registered.
  const { data: rows } = await supabase.rpc("event_attendance", { p_event_id: eventId });
  const people = rows ?? [];
  const confirmed = people.filter((r) => r.status === "registered" || r.status === "accepted").length;
  if (v.capacity < confirmed) {
    return { error: `${confirmed} people already hold a seat, so seats cannot go below ${confirmed}.` };
  }
  if (people.length > 0 && v.mode !== existing.mode) {
    return { error: "The registration type cannot change once people have registered." };
  }
  const regOpenAt = v.reg_open_at ?? existing.reg_open_at;
  if (Date.parse(v.reg_close_at) <= Date.parse(regOpenAt)) {
    return { error: "Registration must close after it opened." };
  }

  const { error } = await supabase.from("events").update({ ...v, reg_open_at: regOpenAt }).eq("event_id", eventId).eq("organiser_id", user.id);
  if (error) return { error: "Could not save the changes." };
  if (!(await saveCriteria(supabase, eventId, criteria.rows))) return { error: "Saved the event, but not the screening criteria." };

  revalidatePath("/organiser");
  revalidatePath(`/organiser/events/${eventId}`);
  revalidatePath("/events");
  revalidatePath(`/events/${eventId}`);
  redirect(`/organiser/events/${eventId}`);
}

export async function setEventStatus(eventId: string, status: Enums<"event_status">) {
  if (!UUID.test(eventId)) return;
  const user = await requireOrganiser();
  const supabase = await createClient();
  await supabase.from("events").update({ status }).eq("event_id", eventId).eq("organiser_id", user.id);
  revalidatePath("/organiser");
  revalidatePath(`/organiser/events/${eventId}`);
  revalidatePath("/events");
}

export type CertificateState = { error: string } | { released: number } | undefined;

// After the event: gives every checked-in student a certificate and a notice, in one transaction.
export async function releaseCertificates(eventId: string): Promise<CertificateState> {
  if (!UUID.test(eventId)) return { error: "Unknown event." };
  await requireOrganiser();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("release_certificates", { p_event_id: eventId });
  if (error) return { error: error.message };
  revalidatePath(`/organiser/events/${eventId}`);
  return { released: data };
}

export async function requestOrganiserAccess() {
  const user = await requireUser();
  if (user.role !== "student") return;
  const supabase = await createClient();
  // The database trigger only lets a student move from none/rejected to pending.
  await supabase.from("users").update({ organiser_status: "pending" }).eq("user_id", user.id);
  revalidatePath("/events");
}

export type ScanResult = {
  ok: boolean;
  reason?: string;
  full_name?: string;
  matric_no?: string | null;
  programme?: string | null;
  photo_url?: string | null;
  event?: string;
  checked_in_at?: string;
  first_at?: string;
  error?: string;
};

export async function checkInTicket(token: string): Promise<ScanResult> {
  await requireOrganiser();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("check_in", { p_token: token.trim() });
  if (error) return { ok: false, error: "Could not check in. Try again." };
  const result = data as ScanResult;
  // The database returns the private storage path; storage policies let this organiser sign it
  // only for students registered to their own events.
  if (result.photo_url) {
    const { data: signed } = await supabase.storage.from("profile-photos").createSignedUrl(result.photo_url, 300);
    result.photo_url = signed?.signedUrl ?? null;
  }
  return result;
}

// Organiser decision on one applicant. Seat checks, waitlisting and the ticket happen in decide_application().
export async function decideApplicant(eventId: string, registrationId: string, accept: boolean) {
  if (!UUID.test(eventId) || !UUID.test(registrationId)) return;
  await requireOrganiser();
  const supabase = await createClient();
  await supabase.rpc("decide_application", { p_registration_id: registrationId, p_accept: accept });
  revalidatePath(`/organiser/events/${eventId}`);
  revalidatePath(`/organiser/events/${eventId}/applicants`);
  revalidatePath(`/events/${eventId}`);
}
