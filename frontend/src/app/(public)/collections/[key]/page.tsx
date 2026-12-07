import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { BookOpen, Terminal } from "lucide-react";
import { KeyValues, Mono, Panel, Status } from "@/components/admin/shared";
import { isObjectCollection, ResultsSections, shownRelease, Table } from "@/components/public/collection-sections";
import { attempt, Problem } from "@/components/public/problem";
import { A, IdLink, Value } from "@/components/public/refs";
import { getOrNull, seg, type CatalogQuery } from "@/lib/public/api";
import { loadCollection, loadDocsIndex } from "@/lib/public/collection";
import { isDapperId, number } from "@/lib/public/ids";

type Props = { params: Promise<{ key: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: `Collection ${decodeURIComponent((await params).key)}` };
}

/** Overview tab: what the collection is, who publishes it, what it holds, and how its CURIEs expand. */
export default async function CollectionOverview({ params, searchParams }: Props) {
  const key = decodeURIComponent((await params).key);
  const release = one((await searchParams).release).slice(0, 100) || undefined;
  const base = `/collections/${seg(key)}`;
  // The query catalog can be slow on a large object collection, so it streams in on its own (QueryNames) and never
  // holds up the page.
  const [detail, docs] = await Promise.all([loadCollection(key, release), loadDocsIndex(key)]);
  if (!detail.ok) return <Problem>{detail.error}</Problem>;
  if (!detail.value) return <Problem>This release of the collection was not found.</Problem>;
  const c = detail.value;
  const isObjects = isObjectCollection(c);
  const { version, current } = shownRelease(c);

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="min-w-0 space-y-6">
        {c.description && <p className="max-w-3xl text-[15px] leading-7">{c.description}</p>}

        <Panel padded title="About this collection">
          <KeyValues rows={[
            ["Handle", <Mono key="h">{c.id}</Mono>],
            ["Organization", c.organization ? <Link key="o" href={`/collections?org=${seg(c.organization.key)}`} className={A}>{c.organization.name || c.organization.key}</Link>
              : c.organization === null ? <span key="o" className="text-muted-foreground">None (published before organizations)</span> : null],
            ["Kind", <span key="k" className="inline-flex items-center gap-2"><Status>{isObjects ? "objects" : "results"}</Status><span className="text-xs text-muted-foreground">{isObjects ? "deposited DAPPER objects" : "claims minted from method result files"}</span></span>],
            ["Methods", c.methods?.length ? c.methods.join(", ") : null],
            ["Owners", c.owners?.length ? <Value key="ow" value={c.owners} /> : null],
            ["DAPPER profile", c.dapper_profile ? <Mono key="p">{c.dapper_profile}</Mono> : null],
            ["Release shown", <span key="r" className="inline-flex flex-wrap items-baseline gap-2">
              <Mono>{version ?? "none"}</Mono>
              {current && <Status tone={current.state === "open" ? "warn" : "good"}>{current.state === "open" ? "open" : release ? current.state : "current"}</Status>}
              {release && <Link href={base} className={`text-xs ${A}`}>show the current release</Link>}
              <Link href={`${base}/releases`} className={`text-xs ${A}`}>all releases</Link>
            </span>],
            ["Release object", c.release && isDapperId(c.release.id) ? <IdLink key="ro" id={c.release.id} /> : <span key="ro" className="text-muted-foreground">Not minted yet (the release is open)</span>],
            ["Source commit", c.release?.git_commit ? <Mono key="g">{c.release.git_commit}</Mono> : null],
            ...(!isObjects && c.claims ? [["Claims minted", number(c.claims.minted)] as [string, ReactNode]] : []),
          ]} />
        </Panel>

        {isObjects && c.objects && (
          <Panel title={`Members by class (${number(c.objects.total)})`} description="The objects in the release shown, by DAPPER class. The Releases tab lists each class's members.">
            <Table head={["Class", "Objects"]} rows={Object.entries(c.objects.classes).sort((a, b) => b[1] - a[1]).map(([name, n]) => [
              <Link key="c" href={`${base}/releases?${new URLSearchParams({ ...(release ? { release } : {}), class: name })}#members`} className={A}>{name}</Link>,
              <span key="n" className="tabular-nums">{number(n)}</span>,
            ])} />
          </Panel>
        )}

        {!isObjects && <ResultsSections c={c} />}

        <Panel padded title="Prefixes" description="How this collection expands the CURIEs its objects use. Object pages link a CURIE only through these expansions.">
          {c.prefixes === undefined ? <p className="text-sm text-muted-foreground">The registry does not report this collection&apos;s prefixes yet.</p>
            : Object.keys(c.prefixes).length === 0 ? <p className="text-sm text-muted-foreground">This collection declares no prefixes.</p>
            : <KeyValues rows={Object.entries(c.prefixes).sort(([a], [b]) => a.localeCompare(b)).map(([p, expansion]) => [p, <Mono key={p}>{String(expansion)}</Mono>])} />}
        </Panel>
      </div>

      <aside className="space-y-4 lg:sticky lg:top-24 lg:self-start">
        <div className="rounded-xl border border-border/60 bg-card p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><Terminal className="size-4 text-brand" aria-hidden />Query it</h2>
          <Suspense fallback={<p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground"><span className="size-3 animate-spin rounded-full border-2 border-muted border-t-muted-foreground motion-reduce:animate-none" aria-hidden />Loading queries…</p>}>
            <QueryNames collection={key} release={release} base={base} isObjects={isObjects} />
          </Suspense>
          <Link href={`${base}/query`} className={`mt-3 inline-block text-xs font-medium ${A}`}>REST, GraphQL and curl examples</Link>
        </div>
        <div className="rounded-xl border border-border/60 bg-card p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><BookOpen className="size-4 text-brand" aria-hidden />Docs</h2>
          {docs.status === "ok" && docs.pages.length > 0
            ? <ul className="mt-2 space-y-1.5">{docs.pages.map(p => <li key={p.page}><Link href={`${base}/docs/${seg(p.page)}`} className={`text-[13px] ${A}`}>{p.title}</Link></li>)}</ul>
            : <p className="mt-2 text-xs leading-5 text-muted-foreground">{docs.status === "ok" ? "This collection has no docs pages yet." : docs.status === "unavailable" ? "Collection docs are not available on this registry yet." : "The docs could not be loaded."}</p>}
        </div>
      </aside>
    </div>
  );
}


/** The collection's query names, loaded apart from the rest of the page. */
async function QueryNames({ collection, release, base, isObjects }: { collection: string; release?: string; base: string; isObjects: boolean }) {
  const queries = await attempt(() => getOrNull<{ queries: CatalogQuery[] }>(`collections/${seg(collection)}/queries`, { release }));
  const list = queries.ok ? queries.value?.queries ?? [] : [];
  if (!queries.ok) return <p className="mt-2 text-xs text-muted-foreground">The query catalog could not be loaded.</p>;
  if (list.length === 0) return <p className="mt-2 text-xs leading-5 text-muted-foreground">{isObjects ? "No query template yet. Read its objects by id, search or batch read: see the Query tab." : "This collection defines no query."}</p>;
  return <ul className="mt-2 space-y-1.5">{list.map(q => <li key={q.name}><Link href={`${base}/query#${seg(q.name)}`} className={`font-mono text-xs ${A}`}>{q.name}</Link></li>)}</ul>;
}
