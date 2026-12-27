import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { btnForest } from "@/lib/ui";
import { logout } from "./auth/actions";
import { SubmitButton } from "@/components/submit-button";

export async function UserNav() {
  const user = await getCurrentUser();

  if (!user) {
    return (
      <div className="flex items-center gap-3">
        <Link href="/signup" className="hidden text-sm font-semibold hover:underline sm:inline">
          Sign up
        </Link>
        <Link href="/login" className={`${btnForest} relative -rotate-3`}>
          Sign in
          <span className="absolute -top-2 -right-2 flex h-5 w-5 items-center justify-center rounded-full bg-ink text-[10px] text-cream">
            →
          </span>
        </Link>
      </div>
    );
  }

  const supabase = await createClient();
  const { count } = await supabase
    .from("notifications")
    .select("notification_id", { count: "exact", head: true })
    .is("read_at", null);
  const unread = count ?? 0;

  const initials = (user.fullName || user.email)
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");

  return (
    <nav aria-label="Account" className="flex items-center gap-1 text-xs font-semibold whitespace-nowrap sm:gap-2 sm:text-sm">
      <Link href="/events" className="rounded-full px-2 py-2 hover:bg-paper md:hidden">
        Events
      </Link>
      {user.role === "student" && (
        <Link href="/history" className="rounded-full px-2 py-2 hover:bg-paper sm:px-3">
          History
        </Link>
      )}
      {user.role === "organiser" && (
        <Link href="/organiser" className="rounded-full bg-sky px-3 py-2 transition hover:-translate-y-0.5">
          My events
        </Link>
      )}
      {user.role === "admin" && (
        <Link href="/admin" className="rounded-full bg-tangerine px-3 py-2 transition hover:-translate-y-0.5">
          Admin
        </Link>
      )}
      <Link
        href="/notifications"
        aria-label={unread ? `Notices, ${unread} unread` : "Notices"}
        className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-paper transition hover:bg-amber"
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M6 9a6 6 0 1 1 12 0c0 6 2.5 7 2.5 7h-17S6 15 6 9" />
          <path d="M10 20a2.2 2.2 0 0 0 4 0" />
        </svg>
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-cherry px-1 text-[10px] text-cream">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </Link>
      <Link href="/profile" aria-label="My profile" className="flex items-center gap-2 rounded-full bg-paper p-1 transition hover:bg-amber lg:pr-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-amber font-display text-xs" title={user.fullName || user.email}>
          {initials}
        </span>
        <span className="hidden max-w-32 truncate lg:inline">{user.fullName || user.email}</span>
        <span className="hidden font-mono text-[10px] uppercase text-muted lg:inline">{user.role}</span>
      </Link>
      <form action={logout}>
        <SubmitButton className="inline-flex items-center gap-1.5 rounded-full px-2 py-2 hover:bg-paper sm:px-3" pendingLabel="Signing out...">
          Sign out
        </SubmitButton>
      </form>
    </nav>
  );
}
