import { Suspense } from "react";
import Link from "next/link";
import { requestPasswordReset } from "../auth/actions";
import { AuthForm } from "../auth/auth-form";
import { AuthShell } from "../auth/auth-shell";

export const metadata = { title: "Forgot password | FCSIT Event Hub" };

export default function ForgotPasswordPage(props: PageProps<"/forgot-password">) {
  return (
    <AuthShell title="Reset password" kicker="// forgot password" tone="sky">
      {/* Only this notice reads the URL, so the rest of the page can still be prerendered. */}
      <Suspense fallback={null}>
        <ExpiredNotice searchParams={props.searchParams} />
      </Suspense>
      <p className="mb-4 text-sm text-muted">Enter the email you signed up with and we will send you a link to choose a new password.</p>
      <AuthForm
        action={requestPasswordReset}
        submitLabel="Send reset link"
        fields={[{ name: "email", label: "Email", type: "email", autoComplete: "email" }]}
      />
      <p className="mt-5 text-sm text-muted">
        Remembered it?{" "}
        <Link href="/login" className="font-bold text-ink underline decoration-amber decoration-4 underline-offset-2">
          Back to sign in
        </Link>
      </p>
    </AuthShell>
  );
}

async function ExpiredNotice({ searchParams }: { searchParams: PageProps<"/forgot-password">["searchParams"] }) {
  const { expired } = await searchParams;
  if (!expired) return null;
  return (
    <p role="alert" className="mb-4 rounded-2xl bg-cherry/10 px-4 py-2 text-sm font-semibold text-cherry">
      That reset link has expired or was already used. Ask for a new one below.
    </p>
  );
}
