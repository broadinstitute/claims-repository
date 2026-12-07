// Pure logic for the DAPPER versions pages (src/app/admin/(console)/dapper), shared with their tests. What a run
// allows mirrors service/dapper_migration.py _claim: the API refuses anything else with a 409.

import type { DapperOverview, MigrationReport, MigrationRun, MigrationState, MigrationTotals } from "./api";

/** A UTC timestamp as ISO 8601. Run timestamps already are; collection outcomes still come as "YYYY-MM-DD HH:MM:SS". */
export function utc(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = value.trim().replace(" ", "T");
  return /(Z|[+-]\d\d:?\d\d)$/i.test(v) ? v : `${v}Z`;
}

/** "0.3.0-a1 → 0.3.0 → 0.3.1": an archived version and the releases DAPPER's converter steps through from it. */
export const chainText = (from: string, steps: string[]) => [from, ...steps].join(" → ");

/** Why the API would refuse this successor release version, or null: 1 to 64 ASCII characters, no spaces. */
export function versionProblem(raw: string): string | null {
  const v = raw.trim();
  if (!v) return "Name the successor release version.";
  if (v.length > 64) return "Use at most 64 characters.";
  if (!/^[\x21-\x7e]+$/.test(v)) return "Use ASCII characters without spaces.";
  return null;
}

export const ACTIVE: readonly MigrationState[] = ["planning", "applying"];
export const isActive = (state: MigrationState) => ACTIVE.includes(state);

type RunLike = Pick<MigrationRun, "state" | "stalled" | "cancel_requested" | "targets_vendored"> & {
  plan: Pick<MigrationReport, "ready"> | { ready?: boolean | null } | null; apply: unknown | null;
};
export type RunActions = {
  /** Planning or applying, with a live heartbeat. */
  running: boolean;
  /** Cancel can be asked for (running, not asked yet). */
  cancel: boolean;
  /** "ready": planned and the plan is ready; "blocked": planned but not ready; null: apply does not apply. */
  apply: "ready" | "blocked" | null;
  /** Apply again to resume: failed or cancelled after apply started, or applying with no heartbeat. */
  resume: boolean;
  /** Plan (again): not applied yet, and not running (a plan whose process stopped is planned again). */
  plan: boolean;
  /** This build vendors a different DAPPER than the run targets: it cannot be planned, applied or resumed. */
  outdated: boolean;
};

export function runActions(run: RunLike): RunActions {
  const s = run.state;
  const running = isActive(s) && !run.stalled;
  const planned = s === "planned";
  const outdated = run.targets_vendored === false;
  return {
    running,
    cancel: running && !run.cancel_requested,
    apply: planned && !outdated ? (run.plan?.ready === true ? "ready" : "blocked") : null,
    resume: !outdated && (((s === "failed" || s === "cancelled") && run.apply !== null) || (s === "applying" && run.stalled)),
    plan: !outdated && (s === "new" || planned || s === "failed" || s === "cancelled" || (s === "planning" && run.stalled)) && run.apply === null,
    outdated,
  };
}

/** Whether a run is (or was last) applying rather than planning. */
export const applyMode = (run: Pick<MigrationRun, "state"> & { apply: unknown | null }) =>
  run.state === "applying" || run.state === "applied" || (run.state !== "planning" && run.apply !== null);

const PHASES: [string, string][] = [["releases", "Collection releases"], ["claims", "Served claims"], ["deposits", "Deposits"],
  ["object_releases", "Object releases"], ["scan", "Scan"]];

/**
 * The phases a run walks, in order, and the index of the one it is in (-1 when its recorded phase is not one of
 * them, e.g. an apply that has not reached its first phase still carries its plan's last one). Applies do not scan.
 */
export function phases(run: Pick<MigrationRun, "state" | "phase"> & { apply: unknown | null }): { list: [string, string][]; at: number } {
  const list = applyMode(run) ? PHASES.filter(([p]) => p !== "scan") : PHASES;
  return { list, at: list.findIndex(([p]) => p === run.phase) };
}

/** What an applied run left undone, from its totals, as short phrases. Empty when nothing was. */
export function applyConcerns(totals: MigrationTotals | null | undefined): string[] {
  if (!totals) return [];
  const out: string[] = [];
  const add = (n: number | null | undefined, one: string, many: string) => { if (n) out.push(`${n.toLocaleString("en-US")} ${n === 1 ? one : many}`); };
  add(totals.blocked_collections, "blocked collection", "blocked collections");
  add(totals.deposits_refused, "refused deposit", "refused deposits");
  add(totals.claims_drift, "claim with template drift", "claims with template drift");
  add(totals.claims_render_error, "claim that cannot render", "claims that cannot render");
  return out;
}

type CollectionRow = DapperOverview["collections"][number];
/** Each collection release's latest outcome: the API returns one row per release and DAPPER version. */
export function latestOutcomes(rows: CollectionRow[]): CollectionRow[] {
  const latest = new Map<string, CollectionRow>();
  for (const c of rows) {
    const key = `${c.collection_key}\u0000${c.version}`;
    const seen = latest.get(key);
    if (!seen || c.recorded_at > seen.recorded_at) latest.set(key, c);
  }
  return [...latest.values()];
}

const show = (v: unknown) => (v !== null && typeof v === "object" ? JSON.stringify(v) : String(v));

/** The current phase's counts ("activity 3", "activities 40", ...) while the run is planning or applying; else none. */
export function progressCounts(run: Pick<MigrationRun, "state" | "progress">): [string, string][] {
  if (!isActive(run.state)) return [];
  const counts = run.progress?.counts;
  return counts && typeof counts === "object" ? Object.entries(counts).map(([k, v]) => [k.replaceAll("_", " "), show(v)]) : [];
}

/** Where an apply that stopped resumes from (the cursor, without counts); empty unless the run can be resumed. */
export function resumeCursor(run: Parameters<typeof runActions>[0] & Pick<MigrationRun, "progress">): [string, string][] {
  if (!runActions(run).resume) return [];
  return Object.entries(run.progress ?? {}).filter(([k]) => k !== "counts").map(([k, v]) => [k.replaceAll("_", " "), show(v)]);
}

type ObjectRelease = MigrationReport["object_releases"][number];
/**
 * The object collections apply needs a successor release version for: the plan's `needs_release_versions` and its
 * object releases with outcome `successor`, each with its object release row when there is one.
 */
export function successorInputs(plan: Pick<MigrationReport, "object_releases" | "needs_release_versions"> | null | undefined): { collection: string; release: ObjectRelease | null }[] {
  if (!plan) return [];
  const rows = new Map((plan.object_releases ?? []).map(e => [e.collection, e]));
  const keys = new Set([...(plan.object_releases ?? []).filter(e => e.outcome === "successor").map(e => e.collection), ...(plan.needs_release_versions ?? [])]);
  return [...keys].sort().map(collection => ({ collection, release: rows.get(collection) ?? null }));
}
