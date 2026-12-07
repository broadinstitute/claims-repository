"use client";

import Link from "next/link";
import { Callout, Mono, Panel, Pre, Status, number, type Tone } from "@/components/admin/shared";
import type { MigrationReport } from "@/lib/admin/api";
import { Capped, Counts, TABLE, byKey } from "./parts";

const RELEASE_TONE: Record<string, Tone> = { checked: "good", republish: "warn", blocked: "bad" };
const OBJECT_TONE: Record<string, Tone> = { unchanged: "neutral", successor: "info", blocked: "bad", no_closed_release: "neutral" };
const collectionHref = (key: string) => `/admin/collections/${encodeURIComponent(key)}`;
const depositHref = (id: string) => `/admin/objects?deposit=${encodeURIComponent(id)}`;

function Sub({ children }: { children: string }) {
  return <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{children}</h3>;
}

function Line({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  return <p className="text-sm"><span className="text-muted-foreground">{label}:</span> {value}</p>;
}

/** A plan or apply report, in the order scripts/dapper_migrate.py summary() prints it. */
/** `previous`: the run is planning or applying again, so this is the report its last attempt left. */
export function Report({ report, phase, previous = false }: { report: MigrationReport; phase: string | null; previous?: boolean }) {
  const v = report.versions;
  const c = report.claims;
  const d = report.deposits;
  const finished = report.ready !== undefined;
  const archived = v.archived.map(a => a.version).join(", ") || "none";
  const byCollection = Object.entries(c.by_collection).sort(([a], [b]) => a.localeCompare(b));
  const samples = Object.entries(c.samples).sort(([a], [b]) => a.localeCompare(b));
  const apply = report.mode === "apply";

  return <div className="space-y-4">
    <div className="space-y-2">
      <p className="text-sm"><span className="font-medium">{apply ? "Apply" : "Plan"}</span> to DAPPER <Mono>{report.to_version}</Mono>
        <span className="text-muted-foreground"> (archived: {archived})</span></p>
      {previous ? <Callout tone="info">From the previous attempt. This run replaces it when it finishes.</Callout>
        : !finished && <Callout tone="warn">This report is incomplete: the run stopped{phase ? ` during ${phase.replaceAll("_", " ")}` : ""} before it finished.</Callout>}
      {v.problems.length > 0 && <Callout tone="bad" role="alert"><ul className="list-disc space-y-1 pl-5">{v.problems.map((p, i) => <li key={i}>{p}</li>)}</ul></Callout>}
    </div>

    <Panel title="Served collection claims" description={`${number(c.total)} served claims, each rendered again with the current DAPPER.`} padded>
      <div className="space-y-4">
        <Counts items={[["same", c.same], ["migrated", c.migrated], ["already migrated", c.already], ["drift", c.drift],
          ["cannot render", c.render_error], ["skipped (blocked)", c.skipped_blocked]]} />
        {byCollection.length > 0 && <div className="-mx-5 overflow-x-auto border-y border-border/50">
          <table aria-label="Served claims by collection" className={TABLE}>
            <thead><tr><th scope="col">Collection</th><th scope="col" className="text-right">Same</th><th scope="col" className="text-right">Migrated</th>
              <th scope="col">From</th><th scope="col" className="text-right">Drift</th><th scope="col" className="text-right">Cannot render</th>
              <th scope="col" className="text-right">Skipped (blocked)</th></tr></thead>
            <tbody>{byCollection.map(([key, s]) => <tr key={key}>
              <td><Link className="font-mono text-xs hover:underline" href={collectionHref(key)}>{key}</Link></td>
              <td className="text-right tabular-nums">{number(s.same)}</td>
              <td className="text-right tabular-nums">{number(s.migrated)}</td>
              <td className="text-xs text-muted-foreground">{byKey(s.from_versions) ?? "—"}</td>
              <td className={`text-right tabular-nums ${s.drift ? "text-destructive" : ""}`}>{number(s.drift)}</td>
              <td className={`text-right tabular-nums ${s.render_error ? "text-destructive" : ""}`}>{number(s.render_error)}</td>
              <td className="text-right tabular-nums">{number(s.skipped_blocked)}</td>
            </tr>)}</tbody>
          </table>
        </div>}
        <Line label="Ids replaced" value={byKey(c.objects_replaced)} />
        {samples.length > 0 && <div className="space-y-2">
          <Sub>Examples</Sub>
          {samples.map(([kind, items]) => <details key={kind}>
            <summary className="cursor-pointer text-sm"><span className="font-medium">{kind.replaceAll("_", " ")}</span> <span className="text-muted-foreground">({number(items.length)} shown)</span></summary>
            <Pre className="mt-2">{items.map(item => JSON.stringify(item)).join("\n")}</Pre>
          </details>)}
        </div>}
      </div>
    </Panel>

    <Panel title="Deposits" description={`${number(d.total)} deposits, each converted from the DAPPER it was written for.`} padded>
      <div className="space-y-4">
        <Counts items={[["same", d.same], ["converted", d.migrated], ["re-minted for replaced references", d.cascade], ["already", d.already],
          ["refused", d.refused], ["skipped (blocked)", d.skipped_blocked]]} />
        <Line label="Written for" value={byKey(d.from_versions)} />
        <Line label="Ids replaced" value={byKey(d.objects_replaced)} />
        {d.refusals.length > 0 && <div className="space-y-2">
          <Sub>Refused</Sub>
          <p className="text-xs text-muted-foreground">The converter refused these. They keep their ids, and each blocks its collection.
            {d.refused > d.refusals.length ? ` ${number(d.refusals.length)} of ${number(d.refused)} are listed.` : ""}</p>
          <Capped className="space-y-2" items={d.refusals} initial={20} render={r => <li key={r.deposit_id} className="rounded-md border border-border/50 px-3 py-2 text-sm">
              <div className="flex flex-wrap items-center gap-2"><Link className="font-mono text-xs hover:underline" href={depositHref(r.deposit_id)}>{r.deposit_id}</Link><span className="text-xs text-muted-foreground">{r.collection ?? "no collection"}</span></div>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs">{r.problems.map((p, i) => <li key={i} className="break-words">{p}</li>)}</ul>
            </li>} />
        </div>}
        {d.notes_total > 0 && <div className="space-y-2">
          <Sub>Converter notes to confirm</Sub>
          <p className="text-xs text-muted-foreground">{number(d.notes_total)} notes{d.notes_total > d.notes.length ? `, ${number(d.notes.length)} listed` : ""}.</p>
          <Capped className="space-y-1 text-sm" items={d.notes} initial={10} render={(n, i) => <li key={`${n.deposit_id}-${i}`} className="break-words">
              <Link className="font-mono text-xs hover:underline" href={depositHref(n.deposit_id)}>{n.deposit_id}</Link>{n.collection && <span className="text-xs text-muted-foreground"> ({n.collection})</span>}: {n.note}
            </li>} />
        </div>}
      </div>
    </Panel>

    <Panel title="Collection releases" description="Results releases are checked; object releases whose members were replaced get a successor release.">
      <div className="space-y-4">
        {report.blocked_collections.length > 0 && <div className="px-5 pt-4"><Callout tone="bad" role="alert">
          <div className="font-medium">Blocked collections. Their claims, deposits and releases are left as they are.</div>
          <ul className="mt-1 list-disc space-y-1 pl-5">{report.blocked_collections.map(b => <li key={b.collection} className="break-words"><Mono>{b.collection}</Mono>: {b.reason}</li>)}</ul>
        </Callout></div>}
        {report.releases.length > 0 && <div className="overflow-x-auto">
          <table aria-label="Results releases" className={TABLE}>
            <thead><tr><th scope="col">Collection</th><th scope="col">Release</th><th scope="col">DAPPER profile</th><th scope="col">Outcome</th><th scope="col">Problems</th></tr></thead>
            <tbody>{report.releases.map(e => <tr key={`${e.collection}/${e.version}`}>
              <td><Link className="font-mono text-xs hover:underline" href={collectionHref(e.collection)}>{e.collection}</Link> <span className="text-xs text-muted-foreground">results</span></td>
              <td><Mono>{e.version}</Mono></td>
              <td><Mono className="text-muted-foreground">{e.dapper_profile ?? "—"}</Mono></td>
              <td><Status tone={RELEASE_TONE[e.outcome] ?? "neutral"}>{e.outcome}</Status></td>
              <td>{e.problems.length ? <ul className="min-w-64 list-disc space-y-0.5 pl-4 text-xs">{e.problems.map((p, i) => <li key={i} className="break-words">{p}</li>)}</ul> : <span className="text-muted-foreground">—</span>}</td>
            </tr>)}</tbody>
          </table>
        </div>}
        {report.object_releases.length > 0 && <div className="overflow-x-auto">
          <table aria-label="Object releases" className={TABLE}>
            <thead><tr><th scope="col">Collection</th><th scope="col">Current</th><th scope="col">Outcome</th><th scope="col">Members replaced</th>
              <th scope="col">Successor release</th><th scope="col">Open releases</th></tr></thead>
            <tbody>{report.object_releases.map(e => <tr key={e.collection}>
              <td><Link className="font-mono text-xs hover:underline" href={collectionHref(e.collection)}>{e.collection}</Link> <span className="text-xs text-muted-foreground">objects</span></td>
              <td><Mono>{e.current ?? "—"}</Mono></td>
              <td><Status tone={OBJECT_TONE[e.outcome] ?? "neutral"}>{e.outcome.replaceAll("_", " ")}</Status>
                {e.reason && <div className="mt-1 min-w-48 break-words text-xs text-muted-foreground">{e.reason}</div>}</td>
              <td className="tabular-nums">{e.members !== undefined ? `${number(e.members_replaced ?? 0)} of ${number(e.members)}` : "—"}</td>
              <td>{e.outcome !== "successor" ? <span className="text-muted-foreground">—</span>
                : e.successor_version ? <Mono>{e.successor_version}</Mono> : <Status tone="warn">not named</Status>}</td>
              <td className="text-xs">{e.open_releases.length
                ? <>{e.open_releases.join(", ")}{e.open_members_replaced ? <div className="text-muted-foreground">{number(e.open_members_replaced)} members replaced in place</div> : null}</>
                : <span className="text-muted-foreground">—</span>}</td>
            </tr>)}</tbody>
          </table>
        </div>}
        {!report.releases.length && !report.object_releases.length && <p className="px-5 py-4 text-sm text-muted-foreground">No collection releases.</p>}
      </div>
    </Panel>

    {report.scan && <Panel title="Scan" description="Every stored object minted under the current DAPPER, to find id changes the phases above do not cover." padded>
      <div className="space-y-3">
        <Counts items={[["stored objects", report.scan.objects], ["covered above", report.scan.covered], ["replaced earlier", report.scan.replaced ?? 0],
          ["release records to publish again", report.scan.republish ?? 0], ["keep their ids", report.scan.same],
          ["not DAPPER-ID-1", report.scan.other_profile], ["uncovered", Object.values(report.scan.uncovered).reduce((a, b) => a + b, 0)]]} />
        <Line label="Uncovered" value={byKey(report.scan.uncovered)} />
        <Line label="Cannot be minted" value={byKey(report.scan.invalid)} />
        {report.scan.samples.length > 0 && <details>
          <summary className="cursor-pointer text-sm">Uncovered examples <span className="text-muted-foreground">({number(report.scan.samples.length)})</span></summary>
          <ul className="mt-2 space-y-1">{report.scan.samples.map(id => <li key={id}>
            <Link className="font-mono text-xs hover:underline" href={`/admin/objects?object=${encodeURIComponent(id)}`}>{id}</Link>
          </li>)}</ul>
        </details>}
      </div>
    </Panel>}

    {apply && <p className="text-sm"><span className="text-muted-foreground">Aliases written:</span> <span className="font-medium tabular-nums">{number(report.aliases_written)}</span></p>}

    {!apply && (report.needs_release_versions ?? []).length > 0 && <p className="text-sm"><span className="text-muted-foreground">Apply needs a successor release version for:</span>{" "}
      {(report.needs_release_versions ?? []).map((k, i) => <span key={k}>{i > 0 && ", "}<Mono>{k}</Mono></span>)}</p>}

    {(report.warnings ?? []).map((w, i) => <Callout key={i} tone="warn">{w}</Callout>)}

    {finished && <Callout tone={report.ready ? "good" : "bad"} role="status">
      <div className="font-medium">{!report.ready ? "Not ready." : apply ? "No blockers." : "Ready to apply."}</div>
      {(report.blockers ?? []).length > 0 && <ul className="mt-1 list-disc space-y-1 pl-5">{(report.blockers ?? []).map((b, i) => <li key={i} className="break-words">{b}</li>)}</ul>}
    </Callout>}
  </div>;
}
