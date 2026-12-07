import type { ReactNode } from "react";
import { Callout, Mono, Panel, Status } from "@/components/admin/shared";
import type { CollectionDetail, CollectionRelease } from "@/lib/public/api";
import { number, plural } from "@/lib/public/ids";

// Building blocks shared by a collection's Overview and Releases tabs.

export function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="border-b border-border/50 text-left text-xs text-muted-foreground">{head.map(h => <th key={h} scope="col" className="px-5 py-2 font-medium">{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-border/50">{rows.map((cells, i) => <tr key={i}>{cells.map((c, j) => <td key={j} className="px-5 py-2 align-top">{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export type ReleaseRow = { version: string; id: string | null; when: string | null; state: string };
export function releaseRow(r: CollectionRelease): ReleaseRow {
  return "state" in r
    ? { version: r.version, id: r.release_id, when: r.closed_at ?? r.opened_at, state: r.state }
    : { version: r.version, id: r.id, when: r.published_at, state: "published" };
}

/** The release a page shows: the one asked for (the API answered it), else the current one, else the open one. */
export function shownRelease(c: CollectionDetail) {
  const releases = c.releases.map(releaseRow);
  const version = c.release?.version ?? releases.find(r => r.state === "open")?.version ?? null;
  const current = releases.find(r => r.version === version);
  const closed = !current || current.state === "published" || current.state === "closed";
  return { releases, version, current, closed };
}

export const isObjectCollection = (c: CollectionDetail) => c.kind === "objects" || !!c.objects;

/** Dimension names from the manifest's dataset_dimensions: a list of names or of {name} entries (or a map). */
function dimensionNames(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(d => (typeof d === "string" ? d : typeof d?.name === "string" ? d.name : null)).filter((d): d is string => !!d);
  return value && typeof value === "object" ? Object.keys(value) : [];
}

/** A results collection's datasets, metric definitions and claim templates. */
export function ResultsSections({ c }: { c: CollectionDetail }) {
  const metrics = Object.entries(c.metrics ?? {});
  return <>
    <Panel padded title={`Datasets (${number(c.datasets_page?.total ?? c.datasets?.length ?? 0)})`} description={`Each dataset is one run of the method, identified by its ${dimensionNames(c.dataset_dimensions).join(" and ") || "dimensions"}.`}>
      {(c.datasets ?? []).length === 0 ? <p className="text-sm text-muted-foreground">No dataset in this release.</p> : (
        <ul className="space-y-1.5 text-sm">
          {c.datasets!.map(d => <li key={d.id} className="flex flex-wrap gap-x-4 gap-y-0.5">
            {Object.entries(d.dimensions).map(([name, v]) => <span key={name}><span className="text-muted-foreground">{name}</span> {v.label ?? v.value}{v.label && v.label !== v.value && <span className="ml-1 font-mono text-[11px] text-muted-foreground">{v.value}</span>}</span>)}
            {d.counts && <span className="text-xs text-muted-foreground">{Object.entries(d.counts).map(([k, n]) => `${number(n)} ${k}`).join(" · ")}</span>}
          </li>)}
          {(c.datasets_page?.total ?? 0) > c.datasets!.length && <li className="text-xs text-muted-foreground">and {plural((c.datasets_page?.total ?? 0) - c.datasets!.length, "more dataset")}</li>}
        </ul>
      )}
    </Panel>
    {metrics.length > 0 && <Panel title="Metrics" description="What each score means. These are method-specific scores, not probabilities unless stated.">
      <Table head={["Metric", "Scale", "Better", "Meaning"]} rows={metrics.map(([name, m]) => [
        <span key="n" className="whitespace-nowrap font-mono text-xs">{name}</span>, <span key="s" className="whitespace-nowrap text-xs">{m.scale ?? "—"}</span>, <span key="b" className="text-xs">{m.better ?? "—"}</span>,
        <span key="d" className="text-xs leading-5">{m.description ?? m.interpretation ?? "—"}</span>,
      ])} />
    </Panel>}
    {(c.templates ?? []).length > 0 && <Panel title="Claim templates" description="Templates turn result rows into DAPPER claims.">
      <Table head={["Template", "For rows of", "Claims"]} rows={c.templates!.map(t => [
        <span key="t" className="font-mono text-xs">{t.name} <span className="text-muted-foreground">v{t.version}</span></span>,
        <span key="f" className="font-mono text-xs">{t.for}</span>,
        <span key="c" className="inline-flex flex-wrap gap-1">{t.claims.map(k => <Status key={k}>{k}</Status>)}</span>,
      ])} />
    </Panel>}
    <Callout>Claims in a results collection are minted when a query first serves them. Search and object pages find them once minted.</Callout>
  </>;
}
