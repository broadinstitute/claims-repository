"use client";

import { useActionState, useId, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Callout } from "@/components/admin/shared";
import { orgKeyFrom } from "@/lib/admin/policy";
import { addMember, changeRole, createOrganization, removeMember, type ActionState } from "@/app/(public)/account/actions";

const SELECT = "h-9 rounded-md border border-input bg-background px-2.5 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50";

function Feedback({ state }: { state: ActionState }) {
  if (!state) return null;
  return <p role={state.ok ? "status" : "alert"} className={`text-sm ${state.ok ? "text-emerald-700 dark:text-emerald-300" : "text-destructive"}`}>{state.message}</p>;
}

/** Name and key for a new team organization; the key follows the name until it is edited. */
export function NewOrganizationForm() {
  const [state, action, pending] = useActionState(createOrganization, null);
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const nameId = useId();
  const keyId = useId();
  const shownKey = keyEdited ? key : orgKeyFrom(name);
  return (
    <form action={action} className="space-y-5">
      <div className="space-y-1.5">
        <label htmlFor={nameId} className="text-sm font-medium">Name</label>
        <Input id={nameId} name="name" required maxLength={120} value={name} onChange={e => setName(e.target.value)} placeholder="Broad DIG Lab" autoComplete="off"
          aria-invalid={state?.field === "name" || undefined} disabled={pending} />
      </div>
      <div className="space-y-1.5">
        <label htmlFor={keyId} className="text-sm font-medium">Key</label>
        <Input id={keyId} name="key" required maxLength={64} value={shownKey} onChange={e => { setKey(e.target.value.toLowerCase()); setKeyEdited(true); }}
          placeholder="broad-dig-lab" autoComplete="off" spellCheck={false} className="font-mono" pattern="[a-z0-9][a-z0-9._\-]{0,63}"
          aria-invalid={state?.field === "key" || undefined} aria-describedby={`${keyId}-hint`} disabled={pending} />
        <p id={`${keyId}-hint`} className="text-xs leading-5 text-muted-foreground">
          The handle people pass to the CLI as <code className="font-mono">--org {shownKey || "<key>"}</code>. Lower-case letters, digits, dots, dashes and underscores. It cannot be changed later.
        </p>
      </div>
      {state && !state.ok && <Callout tone="bad" role="alert">{state.message}</Callout>}
      <Button type="submit" disabled={pending}>{pending ? <><Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />Creating…</> : "Create organization"}</Button>
    </form>
  );
}

export function AddMemberForm({ org }: { org: string }) {
  const [state, action, pending] = useActionState(addMember.bind(null, org), null);
  const emailId = useId();
  const roleId = useId();
  return (
    <form action={action} className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-56 flex-1 space-y-1">
          <label htmlFor={emailId} className="text-xs font-medium text-muted-foreground">Email</label>
          <Input id={emailId} name="email" type="email" required placeholder="colleague@example.org" autoComplete="off" disabled={pending} aria-invalid={state?.field === "email" || undefined} />
        </div>
        <div className="space-y-1">
          <label htmlFor={roleId} className="text-xs font-medium text-muted-foreground">Role</label>
          <select id={roleId} name="role" defaultValue="member" className={`${SELECT} block`} disabled={pending}>
            <option value="member">Member</option>
            <option value="owner">Owner</option>
          </select>
        </div>
        <Button type="submit" disabled={pending}>{pending ? "Adding…" : "Add"}</Button>
      </div>
      <Feedback state={state} />
    </form>
  );
}

/** Role selector and remove button for one member (owners only). */
export function MemberControls({ org, email, role, self, lastOwner }: { org: string; email: string; role: string; self: boolean; lastOwner: boolean }) {
  const [roleState, roleAction, rolePending] = useActionState(changeRole.bind(null, org, email), null);
  const [removeState, removeAction, removePending] = useActionState(removeMember.bind(null, org, email), null);
  const [confirming, setConfirming] = useState(false);
  const pending = rolePending || removePending;
  const state = removeState ?? roleState;
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-2">
        <form action={roleAction}>
          <label className="sr-only" htmlFor={`role-${email}`}>Role of {email}</label>
          <select id={`role-${email}`} name="role" defaultValue={role} disabled={pending || (lastOwner && role === "owner")} className={`${SELECT} h-8 text-[13px]`}
            title={lastOwner && role === "owner" ? "An organization keeps at least one owner" : undefined}
            onChange={e => e.currentTarget.form?.requestSubmit()}>
            <option value="member">Member</option>
            <option value="owner">Owner</option>
          </select>
        </form>
        {confirming ? (
          <form action={removeAction} className="flex items-center gap-1">
            <Button type="submit" size="sm" variant="destructive" disabled={pending}>{removePending ? "Removing…" : self ? "Leave" : "Remove"}</Button>
            <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setConfirming(false)}>Cancel</Button>
          </form>
        ) : (
          <Button type="button" size="sm" variant="ghost" disabled={pending || lastOwner} onClick={() => setConfirming(true)}
            title={lastOwner ? "An organization keeps at least one owner" : undefined}
            className="text-muted-foreground hover:text-destructive">{self ? "Leave" : "Remove"}</Button>
        )}
      </div>
      {state && !state.ok && <p role="alert" className="max-w-64 text-right text-xs text-destructive">{state.message}</p>}
    </div>
  );
}
