import assert from "node:assert/strict";
import { test } from "node:test";
import type { MigrationRun } from "../src/lib/admin/api";
import { applyConcerns, chainText, latestOutcomes, phases, progressCounts, resumeCursor, runActions, successorInputs, utc, versionProblem } from "../src/lib/admin/dapper";

type Run = Parameters<typeof runActions>[0];
const run = (state: MigrationRun["state"], extra: Partial<Run> = {}): Run =>
  ({ state, stalled: false, cancel_requested: false, targets_vendored: true, plan: null, apply: null, ...extra });
const NONE = { running: false, cancel: false, apply: null, resume: false, plan: false, outdated: false };
const READY = { ready: true };

test("migration timestamps are read as UTC", () => {
  assert.equal(utc("2026-12-07 10:15:00"), "2026-12-07T10:15:00Z");
  assert.equal(new Date(utc("2026-12-07 10:15:00")!).toISOString(), "2026-12-07T10:15:00.000Z");
  assert.equal(utc("2026-12-07T10:15:00Z"), "2026-12-07T10:15:00Z");
  assert.equal(utc("2026-12-07T10:15:00+00:00"), "2026-12-07T10:15:00+00:00");
  assert.equal(utc(null), null);
  assert.equal(utc(""), null);
});

test("converter chains read from the archived version to the current one", () => {
  assert.equal(chainText("0.3.0-a1", ["0.3.0", "0.3.1"]), "0.3.0-a1 → 0.3.0 → 0.3.1");
});

test("successor release versions: what the API accepts", () => {
  for (const ok of ["2026.12.1", "v2", " 2026.12.1 ", "a".repeat(64)]) assert.equal(versionProblem(ok), null, ok);
  for (const bad of ["", "   ", "a".repeat(65), "2026 12", "2026.12.1é", "tab\there"]) assert.notEqual(versionProblem(bad), null, JSON.stringify(bad));
});

test("actions follow what the API allows for each state", () => {
  // A new run, or a plan that failed or was cancelled: plan it (again); nothing to apply.
  for (const s of ["new", "failed", "cancelled"] as const) {
    assert.deepEqual(runActions(run(s)), { ...NONE, plan: true }, s);
  }
  // Planned: apply when the plan is ready, else apply is shown blocked; plan again either way.
  assert.equal(runActions(run("planned", { plan: READY })).apply, "ready");
  assert.equal(runActions(run("planned", { plan: { ready: false } })).apply, "blocked");
  assert.equal(runActions(run("planned", { plan: {} })).apply, "blocked");
  assert.equal(runActions(run("planned", { plan: READY })).plan, true);
  // An apply that failed or was cancelled resumes; it is not planned again.
  for (const s of ["failed", "cancelled"] as const) {
    const a = runActions(run(s, { plan: READY, apply: {} }));
    assert.equal(a.resume, true, s);
    assert.equal(a.plan, false, s);
    assert.equal(a.apply, null, s);
  }
  // Running: cancel once; a stalled apply resumes even before it saved a report; a stalled plan is planned again.
  assert.deepEqual(runActions(run("applying", { plan: READY })), { ...NONE, running: true, cancel: true });
  assert.equal(runActions(run("planning", { cancel_requested: true })).cancel, false);
  assert.deepEqual(runActions(run("applying", { stalled: true, plan: READY })), { ...NONE, resume: true });
  assert.deepEqual(runActions(run("planning", { stalled: true })), { ...NONE, plan: true });
  assert.deepEqual(runActions(run("planning", { stalled: true, plan: READY })), { ...NONE, plan: true });
  // Applied: nothing more.
  assert.deepEqual(runActions(run("applied", { plan: READY, apply: {} })), NONE);
});

test("a run for a DAPPER this build no longer vendors cannot be planned, applied or resumed", () => {
  const old = { targets_vendored: false };
  assert.deepEqual(runActions(run("planned", { ...old, plan: READY })), { ...NONE, outdated: true });
  assert.deepEqual(runActions(run("new", old)), { ...NONE, outdated: true });
  assert.deepEqual(runActions(run("failed", { ...old, plan: READY, apply: {} })), { ...NONE, outdated: true });
  assert.deepEqual(runActions(run("applying", { ...old, stalled: true, plan: READY })), { ...NONE, outdated: true });
  assert.deepEqual(runActions(run("planning", { ...old, stalled: true })), { ...NONE, outdated: true });
  // A run still going can still be asked to stop.
  assert.equal(runActions(run("applying", { ...old, plan: READY })).cancel, true);
});

test("phases: plans scan, applies do not, and a phase left from the plan is not the apply's", () => {
  const p = phases({ state: "planning", phase: "claims", apply: null });
  assert.deepEqual(p.list.map(([k]) => k), ["releases", "claims", "deposits", "object_releases", "scan"]);
  assert.equal(p.at, 1);
  assert.equal(phases({ state: "applying", phase: "scan", apply: null }).at, -1);
  assert.deepEqual(phases({ state: "applying", phase: "deposits", apply: null }).list.map(([k]) => k), ["releases", "claims", "deposits", "object_releases"]);
  assert.equal(phases({ state: "failed", phase: "deposits", apply: {} }).list.length, 4);
  assert.equal(phases({ state: "failed", phase: "scan", apply: null }).at, 4);
});

test("an applied run names what it left undone", () => {
  const totals = { claims_migrated: 9, claims_drift: 1, claims_render_error: 0, deposits_migrated: 3, deposits_refused: 2,
    ids_replaced: 12, blocked_collections: 1, successor_releases: 1, uncovered: null };
  assert.deepEqual(applyConcerns(totals), ["1 blocked collection", "2 refused deposits", "1 claim with template drift"]);
  assert.deepEqual(applyConcerns({ ...totals, claims_drift: 0, deposits_refused: 0, blocked_collections: 0 }), []);
  assert.deepEqual(applyConcerns(undefined), []);
});

test("each collection release shows its latest outcome", () => {
  const row = (version: string, dapper: string, at: string, outcome = "migrated") => ({ collection_key: "reveal", version, dapper_version: dapper,
    outcome, successor_version: null, migration_id: "mig_x", detail: null, recorded_at: at });
  const out = latestOutcomes([row("1", "0.3.0", "2026-12-01 10:00:00", "unchanged"), row("1", "0.3.1", "2026-12-06 10:00:00"), row("2", "0.3.1", "2026-12-06 11:00:00")]);
  assert.equal(out.length, 2);
  assert.deepEqual(out.map(r => [r.version, r.dapper_version, r.outcome]), [["1", "0.3.1", "migrated"], ["2", "0.3.1", "migrated"]]);
});

test("progress: the current phase's counts while running; the cursor only when an apply can be resumed", () => {
  const progress = { claims_activity: 3, counts: { activity: 3, activities: 40, claims: 63251 } };
  assert.deepEqual(progressCounts({ state: "applying", progress }), [["activity", "3"], ["activities", "40"], ["claims", "63251"]]);
  assert.deepEqual(progressCounts({ state: "planning", progress: {} }), []);
  assert.deepEqual(progressCounts({ state: "failed", progress }), []);
  assert.deepEqual(resumeCursor({ ...run("failed", { plan: READY, apply: {} }), progress }), [["claims activity", "3"]]);
  assert.deepEqual(resumeCursor({ ...run("applying", { stalled: true, plan: READY }), progress }), [["claims activity", "3"]]);
  assert.deepEqual(resumeCursor({ ...run("applying", { plan: READY }), progress }), []);
  assert.deepEqual(resumeCursor({ ...run("failed"), progress }), []);
});

test("successor inputs: needs_release_versions and the successor object releases, once each", () => {
  const release = (collection: string, outcome: "successor" | "unchanged", successor_version: string | null = null) =>
    ({ collection, kind: "objects" as const, current: "2026.12.0", open_releases: [], outcome, members: 4, members_replaced: 1, successor_version });
  const plan = { object_releases: [release("reveal-b", "successor"), release("reveal-a", "successor", "2026.12.1"), release("other", "unchanged")],
    needs_release_versions: ["reveal-b", "reveal-c"] };
  const out = successorInputs(plan);
  assert.deepEqual(out.map(e => e.collection), ["reveal-a", "reveal-b", "reveal-c"]);
  assert.equal(out[0].release?.successor_version, "2026.12.1");
  assert.equal(out[2].release, null);
  assert.deepEqual(successorInputs({ object_releases: [release("x", "successor")] }).map(e => e.collection), ["x"]);
  assert.deepEqual(successorInputs(null), []);
});
