import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Terminal } from "lucide-react";
import { Callout, KeyValues, Mono } from "@/components/admin/shared";
import { DeviceDecision } from "@/components/public/device-decision";
import { adminDeviceGet, deviceGet, tryAccount, type DeviceRequest } from "@/lib/account/api";
import { normalizeUserCode } from "@/lib/admin/policy";
import { adminAccess, userAccess } from "@/lib/auth";

export const metadata: Metadata = { title: "Approve a CLI sign-in", robots: { index: false, follow: false } };

const shown = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
const when = (iso: string | undefined) => {
  if (!iso) return "—";
  const date = new Date(iso.includes("T") || iso.endsWith("Z") ? iso : `${iso.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC";
};

/**
 * Where `odore login` sends you (its link carries ?code=): look the sign-in up and approve or deny it for yourself.
 * Any signed-in Google account may approve its own CLI sign-in; the token it issues is in that person's name.
 */
export default async function DevicePage({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  const { code: raw } = await searchParams;
  const code = normalizeUserCode(raw);
  const access = await userAccess();
  if (!access.signedIn) redirect(`/signin?next=${encodeURIComponent(code ? `/device?code=${code}` : "/device")}`);
  const user = { email: access.email, name: access.name };
  let lookup = code ? await tryAccount(() => deviceGet<DeviceRequest>(user, `device/${code}`)) : null;
  // An API without the account routes yet: an approved admin (ADMIN_EMAILS, checked on this request) can still
  // decide through the admin routes, so `odore login` keeps working for admins until the API is updated.
  let viaAdmin = false;
  if (code && lookup && !lookup.ok && lookup.error.kind === "unavailable" && lookup.error.status === 404) {
    const admin = await adminAccess();
    if (admin.allowed) {
      lookup = await tryAccount(() => adminDeviceGet<DeviceRequest>({ email: admin.email, name: admin.name }, `device/${code}`));
      viaAdmin = true;
    }
  }

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-brand/10 text-brand"><Terminal className="size-5" aria-hidden /></span>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Approve a CLI sign-in</h1>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            <code className="font-mono text-[13px]">odore login</code> printed a code and a link to this page. Approving gives that terminal a token to publish in your name
            (<span className="font-medium text-foreground">{access.email}</span>) for 30 days, to the organizations you belong to.
          </p>
        </div>
      </div>

      <form method="get" action="/device" className="rounded-xl border border-border/60 bg-card p-5">
        <label htmlFor="device-code" className="text-sm font-medium">Code</label>
        <p className="mt-0.5 text-xs text-muted-foreground">The 8 letters the CLI printed, such as WDJB-MJHT.</p>
        <div className="mt-2.5 flex flex-wrap gap-2">
          <input id="device-code" name="code" defaultValue={code ? shown(code) : raw ?? ""} placeholder="WDJB-MJHT" autoComplete="off" spellCheck={false} maxLength={12}
            aria-invalid={(raw && !code) || undefined}
            className="h-9 w-44 rounded-md border border-input bg-background px-3 font-mono text-sm tracking-widest uppercase shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive" />
          <button type="submit" className="h-9 rounded-md border border-border bg-background px-4 text-sm font-medium shadow-xs hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">Look up</button>
        </div>
        {raw && !code && <p role="alert" className="mt-2 text-xs text-destructive">That is not a code the CLI prints: 8 letters, no vowels or digits.</p>}
      </form>

      {code && lookup && (
        <section aria-labelledby="signin-heading" className="rounded-xl border border-border/60 bg-card p-5">
          <h2 id="signin-heading" className="mb-3 text-base font-semibold">Sign-in <span className="font-mono">{shown(code)}</span></h2>
          {!lookup.ok ? (
            lookup.error.kind === "missing"
              ? <Callout tone="bad" role="alert">No sign-in is waiting with this code. It may have expired (codes last 10 minutes), been decided already, or been mistyped. Run <Mono>odore login</Mono> again for a new code.</Callout>
              : lookup.error.kind === "unavailable" && lookup.error.status === 404
                ? <Callout tone="warn" role="status">This registry does not accept CLI sign-ins from everyone yet; for now only its admins can approve them. Try again once the registry is updated.</Callout>
                : <Callout tone="bad" role="alert">The code could not be looked up. {lookup.error.message}</Callout>
          ) : (
            <div className="space-y-4">
              <Callout tone="warn">Only approve a code you started yourself, on a machine you recognize. Someone who sends you a code is asking for access in your name.</Callout>
              <KeyValues rows={[
                ["Host (reported by the CLI)", <Mono key="h">{lookup.value.host ?? "not given"}</Mono>],
                ["IP address", <Mono key="i">{lookup.value.ip ?? "unknown"}</Mono>],
                ["Client", <Mono key="c">{lookup.value.client ?? "not given"}</Mono>],
                ["Requested", when(lookup.value.requestedAt ?? lookup.value.requested_at)],
                ["Code expires", when(lookup.value.expiresAt ?? lookup.value.expires_at)],
              ]} />
              {viaAdmin && <p className="text-xs text-muted-foreground">Decided through the registry&apos;s admin routes, as an approved admin (this registry has no account routes yet).</p>}
              <DeviceDecision code={code} />
            </div>
          )}
        </section>
      )}
    </div>
  );
}
