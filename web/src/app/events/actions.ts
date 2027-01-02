"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import type { Enums } from "@/lib/database.types";
import { MAX_RESUME_BYTES, RESUME_TOO_BIG } from "@/lib/uploads";

export type RegisterState =
  | { error: string; status?: undefined }
  | { error?: undefined; status: Enums<"registration_status"> }
  | undefined;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type QrTokenState = { token: string; secondsLeft: number } | { error: string };

// Returns a signed token for the student's own ticket. The signing secret stays in the database.
export async function getQrToken(ticketId: string): Promise<QrTokenState> {
  if (!UUID.test(ticketId)) return { error: "Unknown ticket." };
  await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("issue_qr_token", { p_ticket_id: ticketId });
  if (error || !data || typeof data !== "object" || Array.isArray(data)) return { error: "Ticket unavailable." };
  return { token: String(data.token), secondsLeft: Number(data.seconds_left) };
}

// Seat control, duplicate checks and the waitlist all happen inside the database function
// register_for_event(), so two students cannot take the same last seat.
// Bound to an event id in the page: registerForEvent.bind(null, id). useActionState also passes
// the previous state and form data, which this action does not need.
export async function registerForEvent(eventId: string): Promise<RegisterState> {
  if (!UUID.test(eventId)) return { error: "Unknown event." };

  const user = await requireUser();
  if (user.role !== "student") return { error: "Only students can register for events." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("register_for_event", { p_event_id: eventId });
  if (error) return { error: error.message };

  revalidatePath("/events");
  revalidatePath(`/events/${eventId}`);
  return { status: data };
}

export type CancelState = { error: string } | { promoted: number } | undefined;

// Cancelling revokes the ticket and promotes the next waitlisted student, all inside
// the database function cancel_registration(). Bound to an event id in the page.
export async function cancelRegistration(eventId: string): Promise<CancelState> {
  if (!UUID.test(eventId)) return { error: "Unknown event." };
  await requireUser();

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("cancel_registration", { p_event_id: eventId });
  if (error) return { error: error.message };

  revalidatePath("/events");
  revalidatePath(`/events/${eventId}`);
  revalidatePath(`/organiser/events/${eventId}`);
  return { promoted: data };
}

export type ApplyState = { error: string } | { submitted: true } | undefined;

// Reads the words out of the PDF so the database can match them against the event's criteria.
// Scanned resumes have no text layer; they come back empty and are marked "needs review".
async function extractResumeText(file: File): Promise<string> {
  try {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
    const { text } = await extractText(pdf, { mergePages: true });
    return text.replace(/\s+/g, " ").trim();
  } catch {
    return "";
  }
}

// Bound to an event id in the page. Uploads the resume privately, then submit_application()
// creates the pending registration and screens it in one transaction.
export async function applyToEvent(eventId: string, _prev: ApplyState, formData: FormData): Promise<ApplyState> {
  if (!UUID.test(eventId)) return { error: "Unknown event." };
  const user = await requireUser();
  if (user.role !== "student") return { error: "Only students can apply for events." };

  const resume = formData.get("resume");
  if (!(resume instanceof File) || resume.size === 0) return { error: "Attach your resume as a PDF." };
  if (resume.type !== "application/pdf") return { error: "The resume must be a PDF file." };
  if (resume.size > MAX_RESUME_BYTES) return { error: RESUME_TOO_BIG };

  const cgpaText = String(formData.get("cgpa") ?? "").trim();
  const cgpa = cgpaText ? Number(cgpaText) : null;
  if (cgpa !== null && (!Number.isFinite(cgpa) || cgpa < 0 || cgpa > 4)) return { error: "CGPA must be between 0.00 and 4.00." };

  const resumeText = await extractResumeText(resume);
  const supabase = await createClient();

  // Remember any earlier resume for this event (someone re-applying after withdrawing) to tidy up afterwards.
  const { data: previous } = await supabase
    .from("applications")
    .select("resume_url, registrations!inner(event_id, student_id)")
    .eq("registrations.event_id", eventId)
    .eq("registrations.student_id", user.id)
    .maybeSingle();

  const path = `${user.id}/${eventId}-${Date.now()}.pdf`;
  const { error: uploadError } = await supabase.storage.from("resumes").upload(path, resume, { contentType: "application/pdf" });
  if (uploadError) return { error: "Could not upload your resume. Try again." };

  const { error } = await supabase.rpc("submit_application", {
    p_event_id: eventId,
    p_resume_path: path,
    p_resume_text: resumeText,
    p_cgpa: cgpa === null ? null : Math.round(cgpa * 100) / 100,
  });
  if (error) {
    await supabase.storage.from("resumes").remove([path]);
    return { error: error.message };
  }
  if (previous?.resume_url && previous.resume_url !== path) {
    await supabase.storage.from("resumes").remove([previous.resume_url]);
  }

  revalidatePath("/events");
  revalidatePath(`/events/${eventId}`);
  revalidatePath(`/organiser/events/${eventId}`);
  return { submitted: true };
}
