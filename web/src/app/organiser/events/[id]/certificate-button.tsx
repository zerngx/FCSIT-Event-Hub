"use client";

import { useActionState } from "react";
import { btnForest } from "@/lib/ui";
import type { CertificateState } from "../../actions";

export function CertificateButton({ action, count }: { action: () => Promise<CertificateState>; count: number }) {
  const [state, formAction, pending] = useActionState<CertificateState>(action, undefined);
  return (
    <form action={formAction} className="mt-4 flex flex-wrap items-center gap-3">
      <button type="submit" disabled={pending} className={btnForest}>
        {pending ? "Generating..." : `Generate ${count} ${count === 1 ? "certificate" : "certificates"}`}
      </button>
      <p className="text-sm font-semibold">For everyone who was checked in. Each student gets a notice.</p>
      {state && "error" in state && (
        <p role="alert" className="w-full text-sm font-semibold text-cherry">
          {state.error}
        </p>
      )}
    </form>
  );
}
