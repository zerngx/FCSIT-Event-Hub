import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { updatePassword } from "../auth/actions";
import { AuthForm } from "../auth/auth-form";
import { AuthShell } from "../auth/auth-shell";

export const metadata = { title: "Choose a new password | FCSIT Event Hub" };

export default function ResetPasswordPage() {
  return (
    <AuthShell title="New password" kicker="// reset password" tone="sky">
      <Suspense fallback={<p className="text-sm text-muted">Checking your link...</p>}>
        <ResetForm />
      </Suspense>
    </AuthShell>
  );
}

async function ResetForm() {
  // Request-time only: Supabase checks token expiry with Date.now(), which can't run while prerendering.
  await connection();
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();

  if (!data.user) {
    return (
      <p className="text-sm text-muted">
        This page opens from the link in your reset email.{" "}
        <Link href="/forgot-password" className="font-bold text-ink underline decoration-amber decoration-4 underline-offset-2">
          Ask for a new link
        </Link>
      </p>
    );
  }

  return (
    <>
      <p className="mb-4 text-sm text-muted">Choose a new password for {data.user.email}.</p>
      <AuthForm
        action={updatePassword}
        submitLabel="Save new password"
        fields={[
          { name: "password", label: "New password", type: "password", autoComplete: "new-password" },
          { name: "confirm", label: "Type it again", type: "password", autoComplete: "new-password" },
        ]}
      />
    </>
  );
}
