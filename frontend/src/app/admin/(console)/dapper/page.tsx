"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/admin/data-table";
import {
  Callout, Empty, KeyValues, Metric, Mono, PageHeading, Panel, QueryFeedback, Status, When, number, type Tone,
} from "@/components/admin/shared";
import { adminGet, adminPost, type DapperOverview, type MigrationReportSummary, type MigrationRun, type MigrationRunSummary } from "@/lib/admin/api";
import { chainText, isActive, latestOutcomes, utc } from "@/lib/admin/dapper";
import { RunState, TABLE } from "./parts";

const KEY = ["admin", "dapper"];
const OUTCOME_TONE: Record<string, Tone> = { migrated: "good", unchanged: "neutral", blocked: "bad" };
type CollectionRow = DapperOverview["collections"][number];

/** Counts by version, the current version first, then newest first by name; "unrecorded" last. */
function ByVersion({ counts, current, empty }: { counts: Record<string, number>; current: string; empty: string }) {
  const entries = Object.entries(counts).sort(([a], [b]) => (a === current ? -1 : b === current ? 1 : a === "unrecorded" ? 1 : b === "unrecorded" ? -1 : b.localeCompare(a, undefined, { numeric: true })));
  if (!entries.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return <KeyValues rows={entries.map(([v, n]) => [v, <span key={v} className="inline-flex flex-wrap items-center gap-2 tabular-nums">
    {number(n)}{v === current && <Status tone="good">current</Status>}
  </span>])} />;
}

function ReportCell({ report }: { report: MigrationReportSummary | null }) {
  if (!report) return <span className="text-muted-foreground">—</span>;
  const t = report.totals;
  return <div className="space-y-1">
    {report.ready === null ? <Status tone="warn">incomplete</Status> : report.ready ? <Status tone="good">ready</Status> : <Status tone="bad">not ready</Status>}
    {t && <div className="text-xs text-muted-foreground tabular-nums">{number(t.ids_replaced)} ids replaced · {number(t.claims_migrated)} claims · {number(t.deposits_migrated)} deposits</div>}
  </div>;
}

const runColumns: ColumnDef<MigrationRunSummary, unknown>[] = [
  { id: "id", accessorKey: "migration_id", header: "Run", cell: ({ row }) => <Mono>{row.original.migration_id}</Mono> },
  { id: "to", accessorKey: "to_version", header: "To DAPPER", cell: ({ row }) => <Mono>{row.original.to_version}</Mono> },
  { id: "state", accessorKey: "state", header: "State", cell: ({ row }) => <div className="space-y-1">
    <RunState state={row.original.state} stalled={row.original.stalled} />
    {!row.original.targets_vendored && <div><Status tone="warn">other DAPPER</Status></div>}
    {row.original.phase && isActive(row.original.state) && <div className="text-xs text-muted-foreground">{row.original.phase}</div>}
  </div> },
  { id: "plan", header: "Plan", enableSorting: false, cell: ({ row }) => <ReportCell report={row.original.plan} /> },
  { id: "apply", header: "Apply", enableSorting: false, cell: ({ row }) => <ReportCell report={row.original.apply} /> },
  { id: "created", accessorKey: "created_at", header: "Started", meta: { muted: true }, cell: ({ row }) => <div>
    <When value={utc(row.original.created_at)} />{row.original.created_by && <div className="mt-0.5 text-xs">by {row.original.created_by}</div>}
  </div> },
  { id: "finished", accessorFn: r => r.finished_at ?? "", header: "Finished", meta: { muted: true }, cell: ({ row }) => <When value={utc(row.original.finished_at)} /> },
];

const collectionColumns: ColumnDef<CollectionRow, unknown>[] = [
  { id: "collection", accessorKey: "collection_key", header: "Collection", cell: ({ row }) => <Link className="font-mono text-xs hover:underline" href={`/admin/collections/${encodeURIComponent(row.original.collection_key)}`}>{row.original.collection_key}</Link> },
  { id: "version", accessorKey: "version", header: "Release", cell: ({ row }) => <Mono>{row.original.version}</Mono> },
  { id: "dapper", accessorKey: "dapper_version", header: "DAPPER", cell: ({ row }) => <Mono>{row.original.dapper_version}</Mono> },
  { id: "outcome", accessorKey: "outcome", header: "Outcome", cell: ({ row }) => <Status tone={OUTCOME_TONE[row.original.outcome] ?? "neutral"}>{row.original.outcome}</Status> },
  { id: "successor", accessorFn: r => r.successor_version ?? "", header: "Successor release", cell: ({ row }) => row.original.successor_version ? <Mono>{row.original.successor_version}</Mono> : <span className="text-muted-foreground">—</span> },
  { id: "detail", accessorFn: r => r.detail ?? "", header: "Detail", enableSorting: false, cell: ({ row }) => <span className="block min-w-48 max-w-xl break-words text-xs">{row.original.detail ?? "—"}</span> },
  { id: "run", accessorKey: "migration_id", header: "Run", cell: ({ row }) => <Link className="font-mono text-xs hover:underline" href={`/admin/dapper/${encodeURIComponent(row.original.migration_id)}`}>{row.original.migration_id}</Link> },
  { id: "recorded", accessorKey: "recorded_at", header: "Recorded", meta: { muted: true }, cell: ({ row }) => <When value={utc(row.original.recorded_at)} /> },
];

export default function DapperPage() {
  const router = useRouter();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: KEY, queryFn: () => adminGet<DapperOverview>("dapper"),
    // The overview counts every stored object by version, so it refreshes slowly; the run page polls its run.
    refetchInterval: q => (q.state.data?.runs.some(r => isActive(r.state) && !r.stalled) ? 20_000 : false),
  });
  const plan = useMutation({
    mutationFn: () => adminPost<MigrationRun>("dapper/migrations", {}),
    retry: false,
    onSuccess: run => router.push(`/admin/dapper/${encodeURIComponent(run.migration_id)}`),
    // A run can be created and then refused (409) when it starts; the list shows it either way.
    onSettled: () => client.invalidateQueries({ queryKey: KEY }),
  });
  const d = query.data;
  // Each collection release's latest outcome (the API returns one row per release and DAPPER version).
  const collections = useMemo(() => latestOutcomes(d?.collections ?? []), [d]);

  const busy = d?.runs.find(r => isActive(r.state) && !r.stalled) ?? null;
  const problems = d?.versions.problems ?? [];
  const recorded = Object.values(d?.objects_by_version ?? {}).reduce((a, b) => a + b, 0);
  const deposits = Object.values(d?.deposits_by_version ?? {}).reduce((a, b) => a + b, 0);

  return <>
    <PageHeading title="DAPPER versions"
      subtitle="Move everything the repository stores to the DAPPER version this service vendors. Plan a migration (a dry run that only writes its report), review the report, then apply it. A run that stopped is resumed by applying it again."
      actions={<>
        <Button variant="outline" size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}>Refresh</Button>
        <Button size="sm" disabled={!d || plan.isPending || !!busy || problems.length > 0} onClick={() => plan.mutate()}>
          {plan.isPending ? <><Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />Starting…</> : "Plan a migration"}
        </Button>
      </>} />
    {plan.isError && <Callout tone="bad" role="alert">The migration could not be planned. {plan.error.message}</Callout>}
    {busy && <Callout tone="info" role="status">
      Run <Link className="font-mono text-xs underline" href={`/admin/dapper/${encodeURIComponent(busy.migration_id)}`}>{busy.migration_id}</Link> is {busy.state}. One run is active at a time.
    </Callout>}
    {!d ? <QueryFeedback pending={query.isPending} error={query.error} onRetry={() => void query.refetch()} /> : <>
      {problems.length > 0 && <Callout tone="bad" role="alert">
        <div className="font-medium">DAPPER&apos;s converter chain is incomplete. No migration can be planned until the vendored DAPPER ships the missing steps.</div>
        <ul className="mt-1 list-disc space-y-1 pl-5">{problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
      </Callout>}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric title="Vendored DAPPER" value={d.versions.current.version} hint={d.versions.current.commit ? <Mono>{d.versions.current.commit.slice(0, 12)}</Mono> : undefined} />
        <Metric title="Objects with a recorded version" value={number(recorded)} />
        <Metric title="Deposits" value={number(deposits)} hint={d.deposits_by_version.unrecorded ? `${number(d.deposits_by_version.unrecorded)} without a recorded version` : undefined} />
        <Metric title="Aliases" value={number(d.aliases)} hint="Old ids that resolve to their replacement." />
      </div>

      <Panel title="Vendored versions" description="The DAPPER this service vendors, and the converter steps from each archived version to it.">
        <div className="overflow-x-auto"><table aria-label="Vendored DAPPER versions" className={TABLE}>
          <thead><tr><th scope="col">Version</th><th scope="col">Commit</th><th scope="col">Converter chain</th></tr></thead>
          <tbody>
            <tr>
              <td><span className="inline-flex items-center gap-2"><Mono>{d.versions.current.version}</Mono><Status tone="good">current</Status></span></td>
              <td><Mono className="text-muted-foreground">{d.versions.current.commit?.slice(0, 12) ?? "—"}</Mono></td>
              <td className="text-muted-foreground">—</td>
            </tr>
            {[...d.versions.archived].reverse().map(a => {
              const steps = d.versions.chains[a.version];
              return <tr key={a.version}>
                <td><Mono>{a.version}</Mono></td>
                <td><Mono className="text-muted-foreground">{a.commit?.slice(0, 12) ?? "—"}</Mono></td>
                <td>{steps ? <Mono>{chainText(a.version, steps)}</Mono> : <Status tone="bad">no complete chain</Status>}</td>
              </tr>;
            })}
          </tbody>
        </table></div>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Objects by recorded version" description="Stored objects by the DAPPER version recorded for them." padded>
          <ByVersion counts={d.objects_by_version} current={d.versions.current.version} empty="No object has a recorded version yet." />
        </Panel>
        <Panel title="Deposits by version" description="Deposits by the DAPPER version they were checked under." padded>
          <ByVersion counts={d.deposits_by_version} current={d.versions.current.version} empty="No deposits." />
        </Panel>
      </div>

      <Panel title="Collections" description="Each collection release's latest migration outcome.">
        <DataTable label="Collection migration outcomes" data={collections} columns={collectionColumns}
          getRowId={c => `${c.collection_key}/${c.version}`} empty="No migration has been applied yet." />
      </Panel>

      <Panel title="Runs" description="The latest 20 migration runs. Open one to review its report, apply it, or resume it.">
        {d.runs.length
          ? <DataTable label="Migration runs" data={d.runs} columns={runColumns} getRowId={r => r.migration_id}
              onRowClick={r => router.push(`/admin/dapper/${encodeURIComponent(r.migration_id)}`)} rowLabel={r => `Open run ${r.migration_id}`} />
          : <Empty>No migrations yet. Plan one to see what it would change.</Empty>}
      </Panel>
    </>}
  </>;
}
