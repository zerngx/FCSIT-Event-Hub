import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { certificatePdf } from "@/lib/certificate";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The database returns a row only for the signed-in student's own attendance, once the organiser
// has generated the certificates. Everyone else gets "not found".
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const user = await getCurrentUser();
  if (!user || !UUID.test(id)) return new Response("Not found", { status: 404 });

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_certificate", { p_event_id: id });
  if (error || !data.length) return new Response("Not found", { status: 404 });

  const pdf = await certificatePdf(data[0]);
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="certificate-${data[0].certificate_no}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
