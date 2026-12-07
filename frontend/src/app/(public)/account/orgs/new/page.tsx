import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Callout } from "@/components/admin/shared";
import { NewOrganizationForm } from "@/components/public/account-forms";
import { accountGet, tryAccount, type Me } from "@/lib/account/api";
import { userAccess } from "@/lib/auth";

export const metadata: Metadata = { title: "New organization" };

export default async function NewOrganizationPage() {
  const access = await userAccess();
  if (!access.signedIn) redirect("/signin?next=/account/orgs/new");
  const me = await tryAccount(() => accountGet<Me>({ email: access.email, name: access.name }, "me"));
  const unavailable = !me.ok && me.error.kind === "unavailable" && me.error.status === 404;
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <Link href="/account#organizations" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3.5" aria-hidden />Your account</Link>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">New organization</h1>
        <p className="mt-1.5 text-sm leading-6 text-muted-foreground">
          A team organization holds collections that several people publish. You become its owner; add colleagues by email once it exists, even before they have signed in.
        </p>
      </div>
      {unavailable
        ? <Callout tone="warn" role="status">Organizations are not available on this registry yet.</Callout>
        : <div className="rounded-xl border border-border/60 bg-card p-6"><NewOrganizationForm /></div>}
    </div>
  );
}
