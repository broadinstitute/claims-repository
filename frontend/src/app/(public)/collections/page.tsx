import type { Metadata } from "next";
import Link from "next/link";
import { LayoutGrid, Search, Table2, X } from "lucide-react";
import { PageHeading } from "@/components/admin/shared";
import { CollectionCards, CollectionTable, isObjectsKind, orgLabel } from "@/components/public/collections";
import { attempt, Problem } from "@/components/public/problem";
import { PROSE_LINK } from "@/components/markdown";
import { get, type CollectionSummary } from "@/lib/public/api";
import { plural } from "@/lib/public/ids";
import { availableSorts, parseSort, readTrending, sortCollections, SORTS, type TrendingCollection } from "@/lib/public/stars";

export const metadata: Metadata = { title: "Collections" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => ((Array.isArray(v) ? v[0] : v) ?? "").slice(0, 200);
const NO_ORG = "none";

function matches(c: CollectionSummary, words: string[]) {
  const hay = [c.id, c.title, c.description, ...(c.methods ?? []), c.organization?.key, c.organization?.name].filter(Boolean).join(" ").toLowerCase();
  return words.every(w => hay.includes(w));
}

function Chip({ href, active, children, label }: { href: string; active: boolean; children: React.ReactNode; label?: string }) {
  return (
    <Link href={href} aria-current={active ? "true" : undefined} aria-label={label} title={label}
      className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring ${active ? "border-brand bg-brand text-brand-foreground" : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground"}`}>
      {children}
    </Link>
  );
}

/** The trending ranking (all collections with activity this week), for sorting when the API ignores ?sort. */
async function trendingRanking(): Promise<TrendingCollection[] | null> {
  try {
    return readTrending(await get<unknown>("collections/trending", { days: 7, limit: 50 }))?.collections ?? null;
  } catch {
    return null;
  }
}

export default async function CollectionsPage({ searchParams }: Props) {
  const params = await searchParams;
  const q = one(params.q).trim();
  const kind = ["results", "objects"].includes(one(params.kind)) ? one(params.kind) : "";
  const org = one(params.org);
  const wanted = parseSort(one(params.sort));
  const table = one(params.view) === "table";
  // The API is asked for the order; an older one ignores ?sort and the list is sorted here instead.
  const [result, ranking] = await Promise.all([
    attempt(() => get<{ collections: CollectionSummary[] }>("collections", { sort: wanted })),
    wanted === "trending" ? trendingRanking() : Promise.resolve(null),
  ]);
  const listed = result.ok ? result.value.collections : [];
  const sorts = availableSorts(listed, ranking !== null);
  const sort = wanted && sorts.includes(wanted) ? wanted : null;
  const all = sortCollections(listed, sort, ranking);

  const named = all.find(c => c.organization?.key === org);
  const orgName = org === NO_ORG ? "None" : (named && orgLabel(named)) || org;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = all.filter(c => matches(c, words)
    && (!kind || (kind === "objects") === isObjectsKind(c.kind))
    && (!org || (org === NO_ORG ? !c.organization : c.organization?.key === org)));
  const href = (change: Record<string, string>) => {
    const next = new URLSearchParams({ ...(q ? { q } : {}), ...(kind ? { kind } : {}), ...(org ? { org } : {}), ...(sort ? { sort } : {}), ...(table ? { view: "table" } : {}), ...change });
    for (const [k, v] of [...next.entries()]) if (!v) next.delete(k);
    const s = next.toString();
    return s ? `/collections?${s}` : "/collections";
  };
  const filtered = Boolean(q || kind || org);
  const empty = filtered ? "No collection matches these filters." : "No collection has a release yet.";

  return <>
    <PageHeading title="Collections"
      subtitle="Each collection has a short handle, belongs to an organization, publishes numbered releases and answers its own queries. A results collection mints claims from method output files; an objects collection holds deposited DAPPER objects." />

    <div className="space-y-3">
      <form action="/collections" method="get" role="search" className="flex max-w-xl gap-2">
        {kind && <input type="hidden" name="kind" value={kind} />}
        {org && <input type="hidden" name="org" value={org} />}
        {sort && <input type="hidden" name="sort" value={sort} />}
        {table && <input type="hidden" name="view" value="table" />}
        <label htmlFor="collections-q" className="sr-only">Filter collections</label>
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input id="collections-q" name="q" type="search" defaultValue={q} placeholder="Filter collections" autoComplete="off"
            className="h-9 w-full min-w-0 rounded-md border border-input bg-card pr-3 pl-8 text-sm shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50" />
        </div>
        <button type="submit" className="h-9 rounded-md border border-border bg-background px-4 text-sm font-medium shadow-xs hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">Filter</button>
      </form>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Kind">
          <span className="mr-1 text-xs text-muted-foreground">Kind</span>
          <Chip href={href({ kind: "" })} active={!kind}>All</Chip>
          <Chip href={href({ kind: "results" })} active={kind === "results"}>Results</Chip>
          <Chip href={href({ kind: "objects" })} active={kind === "objects"}>Objects</Chip>
        </div>
        {org && (
          // No list of organizations here (there can be many; the search box matches organization names). A link
          // from a collection's organization lands here with ?org=, shown as one filter that can be cleared.
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Organization">
            <span className="mr-1 text-xs text-muted-foreground">Organization</span>
            <Chip href={href({ org: "" })} active label={`Clear the organization filter (${orgName})`}>
              {orgName}<X className="size-3" aria-hidden />
            </Chip>
          </div>
        )}
        {sorts.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Sort">
            <span className="mr-1 text-xs text-muted-foreground">Sort</span>
            <Chip href={href({ sort: "" })} active={!sort}>Default</Chip>
            {SORTS.filter(s => sorts.includes(s.value)).map(s => <Chip key={s.value} href={href({ sort: s.value })} active={sort === s.value}>{s.label}</Chip>)}
          </div>
        )}
        <div className="flex items-center gap-1.5 sm:ml-auto" role="group" aria-label="View">
          <Chip href={href({ view: "" })} active={!table} label="Cards"><LayoutGrid className="size-3.5" aria-hidden />Cards</Chip>
          <Chip href={href({ view: "table" })} active={table} label="Table"><Table2 className="size-3.5" aria-hidden />Table</Chip>
        </div>
      </div>
    </div>

    {!result.ok ? <Problem>{result.error}</Problem> : <>
      {filtered && <p className="text-xs text-muted-foreground">{shown.length} of {plural(all.length, "collection")} {shown.length === 1 ? "matches" : "match"}. <Link href="/collections" className={PROSE_LINK}>Clear filters</Link></p>}
      {table ? <CollectionTable collections={shown} empty={empty} /> : <CollectionCards collections={shown} empty={empty} />}
    </>}
  </>;
}
