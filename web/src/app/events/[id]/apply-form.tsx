"use client";

import { useActionState, useState } from "react";
import { btnForest, input, label } from "@/lib/ui";
import { isFileOver, MAX_RESUME_BYTES, RESUME_TOO_BIG } from "@/lib/uploads";
import type { ApplyState } from "../actions";

export function ApplyForm({
  action,
  criteria,
}: {
  action: (prev: ApplyState, formData: FormData) => Promise<ApplyState>;
  criteria: string[];
}) {
  const [state, formAction, pending] = useActionState(action, undefined);
  const [tooBig, setTooBig] = useState(false);
  const error = tooBig ? RESUME_TOO_BIG : state && "error" in state ? state.error : undefined;

  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        const over = isFileOver(e.currentTarget, "resume", MAX_RESUME_BYTES);
        setTooBig(over);
        if (over) e.preventDefault();
      }}
      className="w-full max-w-sm space-y-4 text-left"
    >
      {criteria.length > 0 && (
        <div className="rounded-2xl bg-cream p-4">
          <p className={label}>The organiser is looking for</p>
          <ul className="mt-1 space-y-1 text-sm">
            {criteria.map((c) => (
              <li key={c}>• {c}</li>
            ))}
          </ul>
        </div>
      )}
      <label className="block">
        <span className={label}>Resume (PDF, up to 4 MB)</span>
        <input name="resume" type="file" accept="application/pdf" required className={`${input} file:mr-3 file:rounded-full file:border-0 file:bg-ink file:px-3 file:py-1 file:text-cream`} />
      </label>
      <label className="block">
        <span className={label}>Current CGPA (optional)</span>
        <input name="cgpa" type="number" min={0} max={4} step={0.01} placeholder="3.50" className={input} />
      </label>
      <p className="text-xs text-muted">
        Your programme and year come from your profile. Only this event&apos;s organiser can open your resume.
      </p>
      {error && (
        <p role="alert" className="rounded-2xl bg-cherry/10 px-4 py-2 text-sm font-semibold text-cherry">
          {error}
        </p>
      )}
      <button type="submit" disabled={pending} className={`${btnForest} w-full py-3`}>
        {pending ? "Sending your application..." : "Submit application"}
      </button>
    </form>
  );
}
