import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

// Landing point for links in Supabase emails (password reset, sign-up confirmation).
// It swaps the one-time code for a session cookie, then sends the person on.
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const nextParam = searchParams.get("next") ?? "/events";
  // Only same-site paths, so the link cannot bounce people to another website.
  const next = nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : "/events";

  const supabase = await createClient();
  const { error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : tokenHash && type
      ? await supabase.auth.verifyOtp({ token_hash: tokenHash, type })
      : { error: new Error("Missing code") };

  if (error) {
    const url = new URL(next === "/reset-password" ? "/forgot-password" : "/login", origin);
    url.searchParams.set("expired", "1");
    return NextResponse.redirect(url);
  }
  return NextResponse.redirect(new URL(next, origin));
}
