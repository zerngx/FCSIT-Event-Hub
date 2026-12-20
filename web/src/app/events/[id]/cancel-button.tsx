"use client";

import { useActionState } from "react";
import { btnGhost } from "@/lib/ui";
import type { CancelState } from "../actions";

export function CancelButton({
  action,
  label,
}: {
  action: (prev: CancelState, formData: FormData) => Promise<CancelState>;
  label: string;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);

  return (
    <form
      action={formAction}
      onSubmit={(e) => {
        if (!window.confirm("Cancel your place? Your seat may go to someone on the waitlist.")) e.preventDefault();
      }}
      className="flex flex-col items-center gap-2"
    >
      <button type="submit" disabled={pending} className={`${btnGhost} text-xs`}>
        {pending ? "Cancelling..." : label}
      </button>
      {state && "error" in state && (
        <p role="alert" className="rounded-2xl bg-cherry/10 px-4 py-2 text-sm font-semibold text-cherry">
          {state.error}
        </p>
      )}
    </form>
  );
}
