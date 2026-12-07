import Link from "next/link";
import { Activity, Boxes, FlaskConical, Star, TrendingUp } from "lucide-react";
import { Status } from "@/components/admin/shared";
import type { CollectionSummary } from "@/lib/public/api";
import { number, plural } from "@/lib/public/ids";
import { queryRunsOf, starsOf, type TrendingCollection } from "@/lib/public/stars";

export const isObjectsKind = (kind: string | null | undefined) => kind === "objects";
/** The kind as a reader would say it (a neutral badge; the manifest's methods are on the Overview tab instead). */
export const kindLabel = (kind: string | null | undefined) => (isObjectsKind(kind) ? "Object collection" : "Results collection");
export const orgLabel = (c: Pick<CollectionSummary, "organization">) => c.organization ? c.organization.name || c.organization.key : null;

/** A star count, shown only when the API reports one. */
export function StarCount({ stars, className = "" }: { stars: number | null; className?: string }) {
  if (stars === null) return null;
  return (
    <span className={`inline-flex items-center gap-1 tabular-nums ${className}`} title={`${plural(stars, "star")}`}>
      <Star className="size-3.5" aria-hidden /><span className="sr-only">Stars: </span>{number(stars)}
    </span>
  );
}

function claimCount(c: CollectionSummary): number | null {
  if (typeof c.claims === "number") return c.claims;
  if (c.claims && typeof c.claims === "object" && typeof c.claims.minted === "number") return c.claims.minted;
  return null;
}

/** One collection as a card: title, organization, kind, methods, description, current release and what it holds. */
export function CollectionCard({ c }: { c: CollectionSummary }) {
  const objects = isObjectsKind(c.kind);
  const Icon = objects ? Boxes : FlaskConical;
  const open = c.state === "open" || (!c.current_release && !c.version);
  const claims = claimCount(c);
  const org = orgLabel(c);
  const runs = queryRunsOf(c);
  return (
    <Link href={`/collections/${encodeURIComponent(c.id)}`}
      className="group flex h-full flex-col rounded-xl border border-border/60 bg-card p-5 transition-[border-color,box-shadow] hover:border-brand/40 hover:shadow-sm focus-visible:outline-2 focus-visible:outline-ring">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand/10 text-brand"><Icon className="size-[18px]" aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <div className="font-medium leading-6 group-hover:underline group-hover:decoration-border group-hover:underline-offset-4">{c.title}</div>
          <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
            <span className="font-mono">{c.id}</span>
            {org && <span>· {org}</span>}
          </div>
        </div>
      </div>
      {c.description && <p className="mt-3 line-clamp-3 text-sm leading-6 text-muted-foreground">{c.description}</p>}
      <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-4">
        <Status>{kindLabel(c.kind)}</Status>
        {open ? <Status tone="warn">release open</Status> : c.version ? <span className="text-xs text-muted-foreground">Release <span className="font-mono text-foreground">{c.version}</span></span> : null}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
        {objects ? <span>{plural(c.objects ?? 0, "object")}</span> : <span>{plural(c.datasets ?? 0, "dataset")}</span>}
        {claims !== null && <span>{plural(claims, "claim")}</span>}
        {runs !== null && runs > 0 && <span>{plural(runs, "query", "queries")} this week</span>}
        <StarCount stars={starsOf(c)} className="ml-auto" />
      </div>
    </Link>
  );
}

/** The registered collections as a gallery of cards. */
export function CollectionCards({ collections, empty = "No collection has a published release yet." }: { collections: CollectionSummary[]; empty?: string }) {
  if (!collections.length) return <p className="rounded-xl border border-dashed border-border px-5 py-8 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {collections.map(c => <li key={c.id}><CollectionCard c={c} /></li>)}
    </ul>
  );
}

/** The same collections as a table (the /collections page's table view): one row each, star counts when known. */
export function CollectionTable({ collections, empty }: { collections: CollectionSummary[]; empty: string }) {
  if (!collections.length) return <p className="rounded-xl border border-dashed border-border px-5 py-8 text-center text-sm text-muted-foreground">{empty}</p>;
  const stars = collections.some(c => starsOf(c) !== null);
  const runs = collections.some(c => queryRunsOf(c) !== null);
  const head = ["Collection", "Organization", "Kind", "Release", "Holds", ...(runs ? ["Queries (7 days)"] : []), ...(stars ? ["Stars"] : [])];
  return (
    <div className="relative overflow-x-auto rounded-xl border border-border/60 bg-card">
      <table className="w-full text-sm">
        <thead><tr className="border-b border-border/60 text-left text-xs text-muted-foreground">
          {head.map(h => <th key={h} scope="col" className={`px-4 py-2.5 font-medium ${h === "Stars" || h.startsWith("Queries") ? "text-right" : ""}`}>{h}</th>)}
        </tr></thead>
        <tbody className="divide-y divide-border/50">
          {collections.map(c => {
            const open = c.state === "open" || (!c.current_release && !c.version);
            return (
              <tr key={c.id} className="align-middle">
                <td className="min-w-48 px-4 py-3">
                  <Link href={`/collections/${encodeURIComponent(c.id)}`} className="font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">{c.title}</Link>
                  <div className="font-mono text-xs text-muted-foreground">{c.id}</div>
                </td>
                <td className="px-4 py-3 text-muted-foreground">{orgLabel(c) ?? "—"}</td>
                <td className="px-4 py-3"><Status>{kindLabel(c.kind)}</Status></td>
                <td className="px-4 py-3">{open ? <Status tone="warn">release open</Status> : <span className="font-mono text-xs">{c.version ?? "—"}</span>}</td>
                <td className="px-4 py-3 text-xs whitespace-nowrap text-muted-foreground">{isObjectsKind(c.kind) ? plural(c.objects ?? 0, "object") : plural(c.datasets ?? 0, "dataset")}</td>
                {runs && <td className="px-4 py-3 text-right tabular-nums">{number(queryRunsOf(c))}</td>}
                {stars && <td className="px-4 py-3 text-right"><StarCount stars={starsOf(c)} className="justify-end" /></td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The home page's "Trending this week" row: the collections most queried and starred over the window. */
export function TrendingRow({ window, collections }: { window: number; collections: TrendingCollection[] }) {
  const span = window === 7 ? "this week" : `in the last ${plural(window, "day")}`;
  return (
    <section aria-labelledby="trending-heading" className="space-y-3">
      <div>
        <h2 id="trending-heading" className="flex items-center gap-2 text-xl font-semibold tracking-tight"><TrendingUp className="size-5 text-brand-accent" aria-hidden />Trending {span}</h2>
        <p className="mt-1 text-sm text-muted-foreground">Ranked by query runs, plus five for each new star, over the last {plural(window, "day")}.</p>
      </div>
      <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {collections.map((c, i) => {
          const org = typeof c.organization === "string" ? c.organization : c.organization?.name || c.organization?.key || null;
          return (
            <li key={c.key}>
              <Link href={`/collections/${encodeURIComponent(c.key)}`}
                className="group flex h-full items-start gap-3 rounded-xl border border-border/60 bg-card p-4 transition-[border-color,box-shadow] hover:border-brand/40 hover:shadow-sm focus-visible:outline-2 focus-visible:outline-ring">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand/10 text-xs font-semibold tabular-nums text-brand" aria-label={`Rank ${i + 1}`}>{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 font-medium leading-6 group-hover:underline group-hover:decoration-border group-hover:underline-offset-4">{c.title || c.key}</span>
                  <span className="block truncate text-xs text-muted-foreground"><span className="font-mono">{c.key}</span>{org && <> · {org}</>}</span>
                  <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1"><Activity className="size-3.5" aria-hidden />{plural(c.query_runs ?? 0, "query run")}</span>
                    {(c.new_stars ?? 0) > 0 && <span className="inline-flex items-center gap-1 text-foreground"><Star className="size-3.5 fill-brand-accent text-brand-accent" aria-hidden />{plural(c.new_stars, "new star")}</span>}
                    {starsOf(c) !== null && <span className="ml-auto tabular-nums">{plural(starsOf(c) ?? 0, "star")} in all</span>}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
