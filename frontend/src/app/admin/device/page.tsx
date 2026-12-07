import { redirect } from "next/navigation";
import { normalizeUserCode } from "@/lib/admin/policy";

export const dynamic = "force-dynamic";

/**
 * Older CLIs print /admin/device?code=...: CLI sign-ins are now approved by anyone, for themselves, at /device
 * (an approved admin there can still decide on the admin routes while the API lacks the account routes).
 */
export default async function AdminDeviceMoved({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  const code = normalizeUserCode((await searchParams).code);
  redirect(code ? `/device?code=${code}` : "/device");
}
