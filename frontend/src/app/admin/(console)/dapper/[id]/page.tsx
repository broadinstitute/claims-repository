"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Suspense, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Callout, CopyButton, KeyValues, Mono, PageHeading, Panel, Pre, QueryFeedback, When } from "@/components/admin/shared";
import { useUrlState } from "@/components/admin/use-url-state";
import { cn } from "@/lib/utils";
import { adminGet, adminPost, type MigrationRun } from "@/lib/admin/api";
import { applyConcerns, isActive, phases, progressCounts, resumeCursor, runActions, successorInputs, utc, versionProblem } from "@/lib/admin/dapper";
import { RunState } from "../parts";
import { Report } from "../report";

const LIST = ["admin", "dapper"];
const runKey = (id: string) => ["admin", "dapper", "run", id];
const spin = <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />;

/** Each phase in order, the current one marked. */
function Phases({ run }: { run: MigrationRun }) {
  const { list, at } = phases(run);
  return <ol className="flex flex-wrap items-center gap-1.5 text-xs" aria-label="Phases">
    {list.map(([p, label], i) => <li key={p} aria-current={i === at ? "step" : undefined}
      className={cn("rounded-md border px-2 py-0.5", i === at ? "border-blue-500/30 bg-blue-500/5 font-medium text-blue-700 dark:text-blue-300"
        : i < at ? "border-border/50 text-foreground" : "border-border/50 text-muted-foreground")}>{label}</li>)}
  </ol>;
}

function Actions({ run }: { run: MigrationRun }) {
  const client = useQueryClient();
  const id = run.migration_id;
  const path = `dapper/migrations/${encodeURIComponent(id)}`;
  const [confirming, setConfirming] = useState(false);
  const settle = (next: MigrationRun) => { client.setQueryData(runKey(id), next); void client.invalidateQueries({ queryKey: LIST, exact: true }); };
  const replan = useMutation({ mutationFn: () => adminPost<MigrationRun>(`${path}/plan`, {}), retry: false, onSuccess: settle });
  const cancel = useMutation({ mutationFn: () => adminPost<MigrationRun>(`${path}/cancel`, {}), retry: false, onSuccess: settle });
  const apply = useMutation({
    mutationFn: (release_versions: Record<string, string>) => adminPost<MigrationRun>(`${path}/apply`, { release_versions }),
    retry: false, onSuccess: next => { setConfirming(false); settle(next); },
  });

  const successors = successorInputs(run.plan);
  const [versions, setVersions] = useState<Record<string, string>>(() =>
    Object.fromEntries(successors.map(e => [e.collection, run.release_versions[e.collection] ?? e.release?.successor_version ?? ""])));
  const [touched, setTouched] = useState(false);
  const confirmBox = useRef<HTMLDivElement>(null);
  useEffect(() => { if (confirming) confirmBox.current?.focus(); }, [confirming]);
  const formId = useId();

  const can = runActions(run);
  const problems = Object.fromEntries(successors.map(e => [e.collection, versionProblem(versions[e.collection] ?? "")]));
  const valid = Object.values(problems).every(p => !p);
  const busy = replan.isPending || cancel.isPending || apply.isPending;
  const body = () => Object.fromEntries(Object.entries(versions).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
  const verb = can.resume ? "Resume" : "Apply";

  if (!can.running && !can.apply && !can.resume && !can.plan) return null;
  return <Panel title="Actions" padded>
    <div className="space-y-4">

      {can.running && <div className="space-y-2">
        <p className="text-sm text-muted-foreground">{run.cancel_requested
          ? "Cancel requested. The run stops after its current batch."
          : `Cancel stops the run after its current batch.${run.state === "applying" ? " Apply it again later to resume." : ""}`}</p>
        <Button size="sm" variant="outline" disabled={busy || !can.cancel} onClick={() => cancel.mutate()}
          className="border-destructive/30 text-destructive hover:bg-destructive/5 hover:text-destructive">
          {cancel.isPending ? <>{spin}Cancelling…</> : "Cancel run"}
        </Button>
        {cancel.isError && <Callout tone="bad" role="alert">The run could not be cancelled. {cancel.error.message}</Callout>}
      </div>}

      {(can.apply || can.resume) && <form className="space-y-4" noValidate
        onSubmit={e => { e.preventDefault(); setTouched(true); if (valid && can.apply !== "blocked") setConfirming(true); }}>
        {can.resume && <p className="text-sm">This run stopped{run.phase ? ` during ${run.phase.replaceAll("_", " ")}` : ""}. Applying it again resumes it; work already done is not repeated.</p>}
        {successors.length > 0 && <fieldset className="space-y-3" disabled={busy || confirming}>
          <legend className="text-sm font-medium">Successor release versions</legend>
          <p className="text-xs text-muted-foreground">Each collection below gets a new release holding its members&apos; new ids. Name its version.</p>
          {successors.map(e => {
            const inputId = `${formId}-${e.collection}`;
            const problem = touched ? problems[e.collection] : null;
            return <div key={e.collection} className="space-y-1">
              <label htmlFor={inputId} className="block text-xs text-muted-foreground">
                <Mono className="text-foreground">{e.collection}</Mono>{e.release && <>, after release {e.release.current ?? "—"} ({e.release.members_replaced ?? 0} of {e.release.members ?? 0} members replaced)</>}
              </label>
              <Input id={inputId} value={versions[e.collection] ?? ""} className="w-72 max-w-full font-mono" autoComplete="off" spellCheck={false}
                placeholder="2026.12.1" aria-invalid={problem ? true : undefined} aria-describedby={problem ? `${inputId}-error` : undefined}
                onChange={ev => { setVersions(cur => ({ ...cur, [e.collection]: ev.target.value })); if (apply.isError) apply.reset(); }} />
              {problem && <p id={`${inputId}-error`} role="alert" className="text-xs text-destructive">{problem}</p>}
            </div>;
          })}
        </fieldset>}
        <div className="rounded-lg border border-border/50 bg-muted/30 px-4 py-3 text-sm leading-6">
          <div className="font-medium">What apply does</div>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            <li>This applies to this deployment&apos;s database only. QA and prod each have their own.</li>
            <li>Old ids keep resolving and gain <Mono>deprecated_by</Mono>.</li>
            <li>Nothing stored is edited, except that open releases are updated in place.</li>
          </ul>
        </div>
        {can.apply === "blocked" && <Callout tone="bad">The plan is not ready to apply.{(run.plan?.blockers ?? []).length > 0 && <ul className="mt-1 list-disc space-y-1 pl-5">{(run.plan?.blockers ?? []).map((b, i) => <li key={i}>{b}</li>)}</ul>}</Callout>}
        {confirming
          ? <div ref={confirmBox} tabIndex={-1} className="space-y-3 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
              <Callout tone="warn">{verb} migration <Mono>{id}</Mono> to DAPPER {run.to_version} on the shared database?</Callout>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" disabled={busy} onClick={() => apply.mutate(body())}>{apply.isPending ? <>{spin}Starting…</> : `${verb} now`}</Button>
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Back</Button>
              </div>
            </div>
          : <Button type="submit" size="sm" disabled={busy || can.apply === "blocked"}>{verb}</Button>}
        {apply.isError && <Callout tone="bad" role="alert">The migration could not be {can.resume ? "resumed" : "applied"}. {apply.error.message}</Callout>}
      </form>}

      {can.plan && <div className="space-y-2">
        <p className="text-sm text-muted-foreground">{run.state === "planning" ? "This plan stopped (its process went away). Plan it again from the start." : run.plan ? "Plan again to see what applying would change now, for example after the store changed." : "Plan this run: a dry run that only writes its report."}</p>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => replan.mutate()}>
          {replan.isPending ? <>{spin}Starting…</> : run.plan ? "Plan again" : "Plan"}
        </Button>
        {replan.isError && <Callout tone="bad" role="alert">The run could not be planned. {replan.error.message}</Callout>}
      </div>}
    </div>
  </Panel>;
}

function RunView() {
  const { id } = useParams<{ id: string }>();
  const client = useQueryClient();
  const { params, update } = useUrlState();
  const query = useQuery({
    queryKey: runKey(id),
    queryFn: () => adminGet<MigrationRun>(`dapper/migrations/${encodeURIComponent(id)}`),
    // Poll while planning or applying (a stalled run too, so a resume elsewhere shows up), like a publish job.
    refetchInterval: q => (q.state.data ? (isActive(q.state.data.state) ? 3000 : false) : q.state.status === "error" ? false : 3000),
    staleTime: 0,
  });
  const run = query.data;
  // When the run stops, refresh the overview; after an apply, everything else the console shows may have changed.
  const settled = useRef<string | null>(null);
  useEffect(() => {
    if (!run || isActive(run.state)) return;
    const mark = `${run.migration_id}-${run.state}-${run.finished_at}`;
    if (settled.current === mark) return;
    settled.current = mark;
    void client.invalidateQueries({ queryKey: LIST, exact: true });
    if (run.state === "applied") void client.invalidateQueries({ queryKey: ["admin"], predicate: q => q.queryKey[1] !== "dapper" });
  }, [run, client]);

  if (!run) return <>
    <PageHeading title="Migration run" subtitle={<Mono>{id}</Mono>} actions={<Button asChild size="sm" variant="outline"><Link href="/admin/dapper">All runs</Link></Button>} />
    <QueryFeedback pending={query.isPending} error={query.error} onRetry={() => void query.refetch()} />
  </>;

  const active = isActive(run.state) && !run.stalled;
  const { list, at } = phases(run);
  const both = run.plan !== null && run.apply !== null;
  const which = both ? (params.get("report") === "plan" ? "plan" : "apply") : run.apply ? "apply" : "plan";
  const report = which === "apply" ? run.apply : run.plan;
  // Planning again or resuming: the report shown is the one the last attempt left, until this one finishes.
  const previous = (which === "apply" && run.state === "applying") || (which === "plan" && run.state === "planning");
  const counts = progressCounts(run);
  const cursor = resumeCursor(run);
  const versions = Object.entries(run.release_versions ?? {});
  const concerns = run.state === "applied" ? applyConcerns(run.apply?.totals) : [];

  return <>
    <PageHeading title="Migration run" subtitle={<span className="inline-flex flex-wrap items-center gap-2"><Mono>{run.migration_id}</Mono><CopyButton text={run.migration_id} /></span>}
      actions={<>
        <Button asChild size="sm" variant="outline"><Link href="/admin/dapper">All runs</Link></Button>
        <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>Refresh</Button>
      </>} />

    <Panel title="Status" padded>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <RunState state={run.state} stalled={run.stalled} />
          {active && <span className="inline-flex items-center gap-2 text-sm"><Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
            {run.state === "planning" ? "Planning" : "Applying"}: {at >= 0 ? list[at][1].toLowerCase() : "starting"}</span>}
        </div>
        {!run.targets_vendored && <Callout tone="warn" role="status">This build vendors a different DAPPER than {run.to_version}, so this run can no longer be planned or applied. <Link className="underline" href="/admin/dapper">Plan a new migration</Link>.</Callout>}
        {counts.length > 0 && <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-sm" aria-live="polite">{counts.map(([k, v]) => <span key={k}>
          <span className="text-muted-foreground">{k}</span> <span className="font-medium tabular-nums">{v}</span></span>)}</div>}
        {(isActive(run.state) || ((run.state === "failed" || run.state === "cancelled") && run.phase)) && <Phases run={run} />}
        {run.stalled && <Callout tone="bad" role="alert">No heartbeat since <When value={utc(run.heartbeat_at)} empty="it started" />: the process running it stopped (a redeploy or a crash).
          {!run.targets_vendored ? "" : run.state === "applying" ? " Apply it again to resume." : " Plan it again."}</Callout>}
        {run.state === "failed" && <div className="space-y-2"><Callout tone="bad" role="alert">The run failed{run.phase ? ` during ${run.phase.replaceAll("_", " ")}` : ""}.{run.apply && run.targets_vendored ? " Apply it again to resume." : ""}</Callout>{run.error && <Pre>{run.error}</Pre>}</div>}
        {run.state === "cancelled" && <Callout tone="warn">The run was cancelled{run.phase ? ` during ${run.phase.replaceAll("_", " ")}` : ""}.{run.apply && run.targets_vendored ? " Apply it again to resume." : ""}</Callout>}
        {run.state === "applied" && (concerns.length
          ? <Callout tone="warn" role="status">Applied, with {concerns.join(", ")}. Those were left as they are; see the report below.</Callout>
          : <Callout tone="good" role="status">Applied. Everything this run covers is stored under DAPPER {run.to_version}.</Callout>)}
        <KeyValues rows={[
          ["To DAPPER", <span key="v" className="inline-flex flex-wrap items-center gap-2"><Mono>{run.to_version}</Mono>{run.to_commit && <Mono className="text-muted-foreground">{run.to_commit.slice(0, 12)}</Mono>}</span>],
          ["Created", <span key="c"><When value={utc(run.created_at)} />{run.created_by ? ` by ${run.created_by}` : ""}</span>],
          ["Started", <When key="s" value={utc(run.started_at)} />],
          ["Finished", <When key="f" value={utc(run.finished_at)} empty={isActive(run.state) ? "Not yet" : "—"} />],
          ["Last heartbeat", <When key="h" value={utc(run.heartbeat_at)} />],
          ...(cursor.length ? [["Apply resumes after", <span key="p" className="inline-flex flex-wrap gap-x-4 gap-y-0.5 text-xs">{cursor.map(([k, v]) => <span key={k}>
            <span className="text-muted-foreground">{k}</span> <Mono>{v}</Mono></span>)}</span>] as [string, ReactNode]] : []),
          ["Successor releases", versions.length ? <span key="r" className="inline-flex flex-wrap gap-x-4 gap-y-0.5 text-xs">{versions.map(([k, v]) => <span key={k}>
            <Mono>{k}</Mono> <span className="text-muted-foreground">→</span> <Mono>{v}</Mono></span>)}</span> : "—"],
        ]} />
      </div>
    </Panel>

    <Actions key={`${run.state}-${run.stalled}-${run.plan ? "p" : ""}-${run.apply ? "a" : ""}`} run={run} />

    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold tracking-tight">{which === "apply" ? "Apply report" : "Plan report"}</h2>
        {both && <div className="flex gap-1" role="group" aria-label="Report">
          {(["apply", "plan"] as const).map(r => <Button key={r} size="sm" variant={which === r ? "secondary" : "ghost"} aria-pressed={which === r}
            onClick={() => update({ report: r === "apply" ? undefined : r })}>{r === "apply" ? "Apply report" : "Plan report"}</Button>)}
        </div>}
      </div>
      {report ? <Report report={report} phase={run.phase} previous={previous} />
        : <p className="text-sm text-muted-foreground">{active ? "The report appears when the run finishes. This page refreshes on its own." : "No report yet."}</p>}
    </div>
  </>;
}

export default function DapperRunPage() {
  return <Suspense fallback={<QueryFeedback pending error={null} />}><RunView /></Suspense>;
}
