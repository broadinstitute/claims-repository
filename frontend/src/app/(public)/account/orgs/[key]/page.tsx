import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Callout, Panel, Status, When } from "@/components/admin/shared";
import { AddMemberForm, MemberControls } from "@/components/public/account-forms";
import { A } from "@/components/public/refs";
import { accountGet, tryAccount, type OrgDetail } from "@/lib/account/api";
import { validOrgKey } from "@/lib/admin/policy";
import { userAccess } from "@/lib/auth";
import { seg } from "@/lib/public/api";

type Props = { params: Promise<{ key: string }>; searchParams: Promise<{ created?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: `Organization ${decodeURIComponent((await params).key)}` };
}

/** One organization: its members (owners add, remove and change roles) and its collections. */
export default async function OrganizationPage({ params, searchParams }: Props) {
  const key = decodeURIComponent((await params).key);
  if (!validOrgKey(key)) notFound();
  const { created } = await searchParams;
  const access = await userAccess();
  if (!access.signedIn) redirect(`/signin?next=${encodeURIComponent(`/account/orgs/${key}`)}`);
  const org = await tryAccount(() => accountGet<OrgDetail>({ email: access.email, name: access.name }, `organizations/${seg(key)}`));
  const back = <Link href="/account#organizations" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3.5" aria-hidden />Your account</Link>;

  if (!org.ok) {
    return <>
      {back}
      <h1 className="text-2xl font-semibold tracking-tight">{key}</h1>
      <Callout tone={org.error.kind === "unavailable" && org.error.status === 404 ? "warn" : "bad"} role="alert">
        {org.error.kind === "unavailable" && org.error.status === 404 ? "Organizations are not available on this registry yet."
          : org.error.kind === "missing" || org.error.kind === "denied" ? `No organization ${key} that you are a member of.` : `Could not load this organization. ${org.error.message}`}
      </Callout>
    </>;
  }
  const o = org.value;
  const owner = o.role === "owner";
  const personal = o.kind === "personal";
  const owners = o.members.filter(m => m.role === "owner").length;

  return <>
    {back}
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{o.name}</h1>
        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span className="font-mono text-xs">{o.key}</span>
          <Status tone={personal ? "neutral" : "info"}>{o.kind}</Status>
          <Status tone={owner ? "good" : "neutral"}>you are {owner ? "an owner" : "a member"}</Status>
        </div>
      </div>
    </div>
    {created && <Callout tone="good" role="status">Organization created. Publish to it with <code className="font-mono text-[13px]">--org {o.key}</code>{owner && !personal ? ", and add the people who will publish with you below." : "."}</Callout>}

    <Panel title={`Members (${o.members.length})`}
      description={personal ? "A personal organization has one member, its owner. Create a team organization to publish with others." : "Members publish this organization's collections from the CLI. Owners also manage members. People added before they sign in can publish once they do."}>
      <ul className="divide-y divide-border/50">
        {o.members.map(m => (
          <li key={m.email} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
            <div className="min-w-[12rem] flex-1">
              <div className="text-sm font-medium [overflow-wrap:anywhere]">{m.name || m.email}{m.email === access.email && <span className="ml-1.5 text-xs font-normal text-muted-foreground">(you)</span>}</div>
              <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                {m.name && <span>{m.email}</span>}
                {!m.signed_in && <Status tone="warn">not signed in yet</Status>}
                {m.added_at && <span>added <When value={m.added_at} /></span>}
              </div>
            </div>
            {owner && !personal
              ? <MemberControls key={`${m.email}:${m.role}`} org={o.key} email={m.email} role={m.role} self={m.email === access.email} lastOwner={m.role === "owner" && owners <= 1} />
              : <Status tone={m.role === "owner" ? "good" : "neutral"}>{m.role}</Status>}
          </li>
        ))}
      </ul>
      {owner && !personal && <div className="border-t border-border/50 px-5 py-4">
        <h2 className="mb-2 text-sm font-semibold">Add someone</h2>
        <AddMemberForm org={o.key} />
      </div>}
    </Panel>

    <Panel title={`Collections (${o.collections.length})`} description={`Collections published in ${o.name}. Publish another with the CLI and --org ${o.key}.`}>
      {o.collections.length === 0 ? <p className="px-5 py-6 text-sm text-muted-foreground">None yet. <Link href="/docs/cli" className={A}>How to publish from the CLI</Link></p> : (
        <ul className="divide-y divide-border/50">
          {o.collections.map(c => (
            <li key={c.key} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
              <span><Link href={`/collections/${seg(c.key)}`} className={`font-medium ${A}`}>{c.title || c.key}</Link> <span className="ml-1 font-mono text-xs text-muted-foreground">{c.key}</span></span>
              <Status>{c.kind === "objects" ? "objects" : "results"}</Status>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  </>;
}
