import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Building2, Plus, Star, Terminal, User } from "lucide-react";
import { Callout, Panel, Status, When } from "@/components/admin/shared";
import { A } from "@/components/public/refs";
import { accountGet, orgKeyOf, orgNameOf, tryAccount, type AccountCollection, type Me } from "@/lib/account/api";
import { userAccess } from "@/lib/auth";
import { get, seg, type CollectionSummary } from "@/lib/public/api";
import { number } from "@/lib/public/ids";
import { readStarred, starsOf } from "@/lib/public/stars";

/** Star counts by collection key from the public list; empty when the API reports none (or is unreachable). */
async function starCounts(): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  try {
    const body = await get<{ collections?: CollectionSummary[] }>("collections");
    for (const c of body.collections ?? []) { const n = starsOf(c); if (n !== null) out.set(c.id, n); }
  } catch { /* no counts */ }
  return out;
}

export const metadata: Metadata = { title: "Your account" };

const BUTTON = "inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-[13px] font-medium shadow-xs hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring";

/** The signed-in person's organizations and collections (GET /v1/account/me and /v1/account/collections). */
export default async function AccountPage() {
  const access = await userAccess();
  if (!access.signedIn) redirect("/signin?next=/account");
  const user = { email: access.email, name: access.name };
  const [me, collections, starredList, counts] = await Promise.all([
    tryAccount(() => accountGet<Me>(user, "me")),
    tryAccount(() => accountGet<{ collections: AccountCollection[] }>(user, "collections")),
    tryAccount(() => accountGet<unknown>(user, "stars")),
    starCounts(),
  ]);
  // GET /v1/account/stars (contract B). An API without it leaves the Starred section out.
  const starred = starredList.ok ? readStarred(starredList.value) : null;
  const starsMissing = !starredList.ok && starredList.error.kind === "unavailable" && starredList.error.status === 404;
  const unavailable = !me.ok && me.error.kind === "unavailable" && me.error.status === 404;
  const orgs = me.ok ? me.value.organizations ?? [] : [];
  const mine = collections.ok ? collections.value.collections ?? [] : [];
  const orgName = new Map(orgs.map(o => [o.key, o.name]));

  return <>
    <div className="flex flex-wrap items-center gap-4">
      <span className="grid size-12 place-items-center rounded-full bg-brand text-brand-foreground"><User className="size-5" aria-hidden /></span>
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight">{(me.ok && me.value.name) || (access.name !== "Local development" ? access.name : null) || "Your account"}</h1>
        <p className="text-sm text-muted-foreground">
          {access.email}
          {me.ok && me.value.personal_org && <> · personal organization <span className="font-mono text-xs text-foreground">{me.value.personal_org}</span></>}
        </p>
        {access.bypass && <div className="mt-1.5"><Status tone="warn">sign-in bypassed (local development)</Status></div>}
      </div>
    </div>

    {unavailable && <Callout tone="warn" role="status">
      Accounts and organizations are not available on this registry yet. You are signed in as <span className="font-medium">{access.email}</span>; your organizations and collections will appear here once the registry supports them.
    </Callout>}
    {!me.ok && !unavailable && <Callout tone="bad" role="alert">Could not load your account. {me.error.message}</Callout>}

    <section id="organizations" className="scroll-mt-24">
      <Panel title="Organizations" description="Collections belong to organizations. You publish to any organization you are a member of; owners add and remove people."
        action={!unavailable ? <Link href="/account/orgs/new" className={BUTTON}><Plus className="size-3.5" aria-hidden />New organization</Link> : undefined}>
        {!me.ok ? <p className="px-5 py-6 text-sm text-muted-foreground">{unavailable ? "Not available yet." : "Not loaded."}</p>
          : orgs.length === 0 ? <p className="px-5 py-6 text-sm text-muted-foreground">You are not in any organization yet.</p>
          : <ul className="divide-y divide-border/50">
            {orgs.map(o => (
              <li key={o.key}>
                <Link href={`/account/orgs/${seg(o.key)}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3.5 transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                  <Building2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{o.name}</span>
                    <span className="block font-mono text-xs text-muted-foreground">{o.key}</span>
                  </span>
                  <span className="flex gap-1.5"><Status tone={o.kind === "personal" ? "neutral" : "info"}>{o.kind}</Status><Status tone={o.role === "owner" ? "good" : "neutral"}>{o.role}</Status></span>
                </Link>
              </li>
            ))}
          </ul>}
      </Panel>
    </section>

    <section id="collections" className="scroll-mt-24">
      <Panel title="My collections" description="Collections in your organizations, and older collections you published or opened a release of.">
        {!collections.ok ? <p className="px-5 py-6 text-sm text-muted-foreground">{collections.error.kind === "unavailable" && collections.error.status === 404 ? "Not available yet." : `Could not load them. ${collections.error.message}`}</p>
          : mine.length === 0 ? <div className="px-5 py-6 text-sm text-muted-foreground">No collection yet. Collections are published from the <code className="font-mono text-[13px]">odore</code> CLI: <Link href="/docs/cli" className={A}>see how</Link>.</div>
          : <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-border/50 text-left text-xs text-muted-foreground">{["Collection", "Organization", "Kind", "Release", "Last activity", ...(counts.size ? ["Stars"] : [])].map(h => <th key={h} scope="col" className={`px-5 py-2 font-medium ${h === "Stars" ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-border/50">
                {mine.map(c => {
                  const org = orgKeyOf(c.organization);
                  return (
                    <tr key={c.key}>
                      <td className="px-5 py-2.5 align-top"><Link href={`/collections/${seg(c.key)}`} className={`font-medium ${A}`}>{c.title || c.key}</Link><div className="font-mono text-xs text-muted-foreground">{c.key}</div></td>
                      <td className="px-5 py-2.5 align-top">{org ? <Link href={`/account/orgs/${seg(org)}`} className={A}>{orgName.get(org) ?? orgNameOf(c.organization)}</Link> : <span className="text-muted-foreground">none</span>}</td>
                      <td className="px-5 py-2.5 align-top"><Status>{c.kind === "objects" ? "objects" : "results"}</Status></td>
                      <td className="px-5 py-2.5 align-top">{c.state === "open" ? <Status tone="warn">open</Status> : c.current_release ? <span className="text-xs text-muted-foreground">{c.state ?? "published"}</span> : <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-5 py-2.5 align-top text-xs"><When value={c.last_activity_at} /></td>
                      {counts.size > 0 && <td className="px-5 py-2.5 text-right align-top tabular-nums text-muted-foreground">{counts.has(c.key) ? number(counts.get(c.key)) : "—"}</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>}
      </Panel>
    </section>

    {!starsMissing && <section id="starred" className="scroll-mt-24">
      <Panel title="Starred" description="Collections you starred, newest first. Star a collection from its page.">
        {starred === null ? <p className="px-5 py-6 text-sm text-muted-foreground">Could not load them. {!starredList.ok ? starredList.error.message : "The registry answered something this page could not read."}</p>
          : starred.length === 0 ? <p className="px-5 py-6 text-sm text-muted-foreground">You have not starred a collection yet. <Link href="/collections" className={A}>Browse collections</Link>.</p>
          : <ul className="divide-y divide-border/50">
            {starred.map(c => (
              <li key={c.key}>
                <Link href={`/collections/${seg(c.key)}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3.5 transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
                  <Star className="size-4 shrink-0 fill-brand-accent text-brand-accent" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{c.title || c.key}</span>
                    <span className="block text-xs text-muted-foreground"><span className="font-mono">{c.key}</span>{orgNameOf(c.organization) && <> · {orgNameOf(c.organization)}</>}</span>
                  </span>
                  <span className="flex items-center gap-3 text-xs text-muted-foreground">
                    {typeof c.stars === "number" && <span className="tabular-nums">{number(c.stars)} {c.stars === 1 ? "star" : "stars"}</span>}
                    {c.starred_at && <span>starred <When value={c.starred_at} /></span>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>}
      </Panel>
    </section>}

    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-card px-5 py-4">
      <div className="flex items-start gap-3">
        <Terminal className="mt-0.5 size-4 text-brand" aria-hidden />
        <div>
          <div className="text-sm font-medium">Publish from the CLI</div>
          <p className="text-xs leading-5 text-muted-foreground">Run <code className="font-mono">odore login</code>; it prints a link here to approve. Then publish with <code className="font-mono">--org &lt;key&gt;</code>.</p>
        </div>
      </div>
      <div className="flex gap-2">
        <Link href="/device" className={BUTTON}>Approve a CLI sign-in</Link>
        <Link href="/docs/cli" className={BUTTON}>CLI guide</Link>
      </div>
    </div>
  </>;
}
