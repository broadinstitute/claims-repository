import { userAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Who is signed in, for the header menu on pages built ahead of time (the docs and About). Only the person's own
 * name and email, never a token or an assertion.
 */
export async function GET() {
  const access = await userAccess();
  const body = access.signedIn ? { signedIn: true, email: access.email, name: access.name, bypass: access.bypass } : { signedIn: false };
  return Response.json(body, { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } });
}
