"use client";

import { useActionState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/admin/shared";
import { decideDevice } from "@/app/(public)/account/actions";

/** Approve or deny one pending CLI sign-in as the signed-in person. */
export function DeviceDecision({ code }: { code: string }) {
  const [approved, approve, approving] = useActionState(decideDevice.bind(null, code, true), null);
  const [denied, deny, denying] = useActionState(decideDevice.bind(null, code, false), null);
  const result = approved ?? denied;
  const pending = approving || denying;
  if (result?.ok) {
    return result.status === "approved"
      ? <Callout tone="good" role="status">Approved. The CLI{result.host ? <> on <span className="font-mono text-xs">{result.host}</span></> : null} receives its token within a few seconds and prints the account it signed in as. You can close this page.</Callout>
      : <Callout tone="warn" role="status">Denied. The CLI stops and nothing is issued.</Callout>;
  }
  return (
    <div className="space-y-3">
      {result && !result.ok && <Callout tone="bad" role="alert">{result.message}</Callout>}
      <div className="flex flex-wrap gap-2">
        <form action={approve}>
          <Button type="submit" disabled={pending}>{approving ? <><Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />Approving…</> : "Approve"}</Button>
        </form>
        <form action={deny}>
          <Button type="submit" variant="outline" disabled={pending} className="border-destructive/30 text-destructive hover:bg-destructive/5 hover:text-destructive">{denying ? "Denying…" : "Deny"}</Button>
        </form>
      </div>
    </div>
  );
}
