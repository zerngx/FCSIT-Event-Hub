"use client";

import { startTransition, useActionState, useState } from "react";
import { btnForest, input, label } from "@/lib/ui";
import { PROGRAMMES } from "@/lib/programmes";
import type { EventFormState } from "../actions";

export type CriteriaValues = {
  requiredSkills: string; // comma-separated
  optionalSkills: string;
  minCgpa: string;
  programmes: string[];
  minYear: string;
};

export type EventFormValues = {
  title: string;
  description: string;
  venue: string;
  startAt: string; // datetime-local value, Malaysia time
  endAt: string;
  regOpenAt: string;
  regCloseAt: string;
  cancelDeadline: string; // empty = until the event starts
  capacity: number;
  mode: "open" | "application";
  criteria?: CriteriaValues;
};

// Used for both "new event" and "edit event". The server action is passed in already bound.
export function EventForm({
  action,
  initial,
  submitLabel,
  modeLocked = false,
  minCapacity = 1,
}: {
  action: (prev: EventFormState, formData: FormData) => Promise<EventFormState>;
  initial?: EventFormValues;
  submitLabel: string;
  modeLocked?: boolean;
  minCapacity?: number;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const [mode, setMode] = useState<"open" | "application">(initial?.mode ?? "open");
  const c = initial?.criteria;

  return (
    <form
      // Submitted by hand because React empties a form after its action runs, which would wipe
      // everything the organiser typed whenever one field is wrong.
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => formAction(data));
      }}
      className="space-y-4"
    >
      <label className="block">
        <span className={label}>Title</span>
        <input name="title" defaultValue={initial?.title} required maxLength={150} className={input} />
      </label>
      <label className="block">
        <span className={label}>Description</span>
        <textarea name="description" defaultValue={initial?.description} rows={4} className={input} />
      </label>
      <label className="block">
        <span className={label}>Venue</span>
        <input name="venue" defaultValue={initial?.venue} maxLength={120} className={input} />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className={label}>Starts (Malaysia time)</span>
          <input name="start_at" type="datetime-local" defaultValue={initial?.startAt} required className={input} />
        </label>
        <label className="block">
          <span className={label}>Ends (Malaysia time)</span>
          <input name="end_at" type="datetime-local" defaultValue={initial?.endAt} required className={input} />
        </label>
        <label className="block">
          <span className={label}>Registration opens (empty = now)</span>
          <input name="reg_open_at" type="datetime-local" defaultValue={initial?.regOpenAt} className={input} />
        </label>
        <label className="block">
          <span className={label}>Registration closes</span>
          <input name="reg_close_at" type="datetime-local" defaultValue={initial?.regCloseAt} required className={input} />
        </label>
        <label className="block">
          <span className={label}>Cancel until (empty = event start)</span>
          <input name="cancel_deadline" type="datetime-local" defaultValue={initial?.cancelDeadline} className={input} />
        </label>
        <label className="block">
          <span className={label}>Seats{minCapacity > 1 ? ` (at least ${minCapacity}, already taken)` : ""}</span>
          <input name="capacity" type="number" min={minCapacity} max={9999} defaultValue={initial?.capacity ?? 50} required className={input} />
        </label>
      </div>
      <label className="block">
        <span className={label}>Registration type</span>
        {modeLocked && <input type="hidden" name="mode" value={initial?.mode} />}
        <select
          name={modeLocked ? undefined : "mode"}
          value={mode}
          onChange={(e) => setMode(e.target.value === "application" ? "application" : "open")}
          disabled={modeLocked}
          className={`${input} disabled:opacity-60`}
        >
          <option value="open">Open: one-click registration</option>
          <option value="application">Application: resume and screening</option>
        </select>
        {modeLocked && <span className="mt-1 block text-xs text-muted">Locked because people have already registered.</span>}
      </label>
      {mode === "application" && (
        <fieldset className="space-y-4 rounded-3xl border-2 border-ink/10 p-4 sm:p-5">
          <legend className="px-2 font-display text-lg uppercase">Screening criteria</legend>
          <p className="text-xs text-muted">
            Applicants are checked against these and ranked for you. Nobody is rejected automatically: you make every
            decision. Leave a field empty to skip it.
          </p>
          <label className="block">
            <span className={label}>Required skills (comma-separated, found in the resume)</span>
            <input name="required_skills" defaultValue={c?.requiredSkills} placeholder="Python, Git" maxLength={300} className={input} />
          </label>
          <label className="block">
            <span className={label}>Nice-to-have skills (raise the rank only)</span>
            <input name="optional_skills" defaultValue={c?.optionalSkills} placeholder="React, Figma" maxLength={300} className={input} />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className={label}>Minimum CGPA</span>
              <input name="min_cgpa" type="number" min={0} max={4} step={0.01} defaultValue={c?.minCgpa} placeholder="3.00" className={input} />
            </label>
            <label className="block">
              <span className={label}>Minimum year of study</span>
              <select name="min_year" defaultValue={c?.minYear ?? ""} className={input}>
                <option value="">Any year</option>
                {[1, 2, 3, 4].map((y) => (
                  <option key={y} value={y}>
                    Year {y} or above
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div>
            <span className={label}>Programmes (none ticked = any programme)</span>
            <div className="grid gap-2 sm:grid-cols-2">
              {PROGRAMMES.map((p) => (
                <label key={p} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="programmes" value={p} defaultChecked={c?.programmes.includes(p)} className="h-4 w-4 accent-forest" />
                  {p}
                </label>
              ))}
            </div>
          </div>
        </fieldset>
      )}
      {state?.error && (
        <p role="alert" className="rounded-2xl bg-cherry/10 px-4 py-2 text-sm font-semibold text-cherry">
          {state.error}
        </p>
      )}
      <button type="submit" disabled={pending} className={btnForest}>
        {pending ? "Saving..." : submitLabel}
      </button>
    </form>
  );
}
