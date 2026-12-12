"""DAPPER version migrations: bring every stored object, and every served collection claim, up to the vendored DAPPER.

DAPPER ships a converter step with every release that changes a shape (vendor/dapper/converter/migrate.py, STEPS),
and the steps chain: a document written for any earlier release reaches the current one by applying each step in
turn, then is re-minted and verified. This module applies that chain to what the repository stores. The operator's
guide is docs/dapper-version-migration.md; the callers are thin: scripts/dapper_migrate.py, the admin API
(/v1/admin/api/dapper/...) and the admin console's DAPPER versions page.

A migration is a run (dapper_migrations). It is PLANNED first: a dry run that computes everything an apply would
do and writes only its report. It is then APPLIED. Both walk the same phases, in this order:

  releases   Every published results-collection release is checked: its own records (ResultCollection, Datasets,
             Files) and the Activities of its mint contexts must keep their ids under the current DAPPER, since
             they are what its claims point at. A release that does not is `blocked`: it must be published again
             from its source, and its served claims are left as they are.
  claims     Every served collection claim (result_claims) is rendered again from its row with the current
             DAPPER. When the id changes, the change must be EXPLAINED: re-minting the fresh render with the
             DAPPER version the claim was served under must reproduce the recorded id exactly. Then the new claim
             and its data-plane objects are stored, the new claim is recorded in result_claims, the old documents
             are stored too when they were not (so the old ids keep resolving to the exact bytes), and every
             changed id gets an alias. A change nothing explains is template drift: refused, reported.
  deposits   Every deposit, in the order received, is rebuilt as the document it was (its objects and edges),
             references to ids already replaced are rewritten, and DAPPER's converter takes it from the version
             it was written for to the current one. The result is validated like a deposit and written as a new
             deposit by this run (deposits.migration_id), with an alias for every changed id. A document the
             converter refuses is listed with every problem, keeps its ids, and blocks its collection.
  object_releases
             An object collection whose current, closed release lost members to aliases gets a successor release
             holding the new ids (and the unchanged members), opened and closed by this run under the version an
             admin names; its ResultCollection names the old one in was_revision_of. Open releases are updated
             in place (they are not published). A blocked collection gets nothing.
  scan       (plan only, optional) Every stored DAPPER-ID-1 object is minted under the current DAPPER; an object
             whose id changes and that no phase above covers is listed as uncovered.

Nothing stored is ever edited or deleted, except the membership of an OPEN object release, so an older build
reading the same database keeps working. Every write is keyed by content ids (insert-or-ignore), so applying a run
again, or resuming one that stopped, changes nothing already done; the run's progress cursor only saves time. Run a
new migration after every deploy that changes the vendored DAPPER, and again once every build that writes to the
database runs that DAPPER. QA and prod each have their own database, so each needs its own run.
"""
from __future__ import annotations

import importlib.util
import json
import re
import secrets
import threading
import time
from collections import Counter, defaultdict
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from functools import lru_cache

from . import api_keys, db, text_index
from . import dapper_validation as dval
from .collections import identity as cidn
from .collections import identity_versions as iv
from .collections import objects as cobjects
from .collections import serve as cserve
from .collections.engine import MintContext
from .collections.publish import dataset_ns
from .collections.store import get_store
from .refs import dapper_refs

PROFILE = "DAPPER-ID-1"
ID_IN_TEXT = re.compile(r"dapper:[A-Za-z]+\.[A-Za-z0-9_-]{32}")
STALE_SECONDS = 180      # a run whose heartbeat is older than this has stopped (a redeploy, a crash)
GROUPS_PER_COMMIT = 100  # served-claim render groups written per transaction
SCAN_BATCH = 1000
SAMPLES = 25             # examples kept per kind of finding
MAX_LISTED = 2000        # refusals and converter notes listed in full up to this many
STATES = ("new", "planning", "planned", "applying", "applied", "failed", "cancelled")


class MigrationError(ValueError):
    """A run cannot be started, or cannot go on, as asked."""


class Cancelled(Exception):
    pass


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


def _parse(ts) -> datetime | None:
    if not ts:
        return None
    if isinstance(ts, datetime):
        return ts.replace(tzinfo=timezone.utc) if ts.tzinfo is None else ts
    return datetime.strptime(str(ts)[:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)


# --- the vendored versions and DAPPER's converter ----------------------------------------------------------------

@lru_cache(maxsize=1)
def converter():
    """DAPPER's converter as vendored with the current schema (vendor/dapper/converter/migrate.py)."""
    path = iv.CURRENT / "converter" / "migrate.py"
    spec = importlib.util.spec_from_file_location("dapper_converter", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@lru_cache(maxsize=1)
def versions() -> tuple:
    """Every vendored DAPPER version, oldest first; the last is the current one (vendor/dapper)."""
    return (*iv.archived(), iv.current())


def current() -> iv.DapperVersion:
    return versions()[-1]


def version(name: str) -> iv.DapperVersion | None:
    return next((v for v in versions() if v.version == name), None)


def chain(from_version: str) -> list[str]:
    """The releases DAPPER's converter steps through from `from_version` to the current one (empty when already
    current). Raises MigrationError when a step is missing: every DAPPER release that changes a shape must ship one."""
    steps, target, out, seen = converter().STEPS, current().version, [], {from_version}
    v = from_version
    while v != target:
        if v not in steps:
            raise MigrationError(f"DAPPER's converter has no step from {v} (on the way to {target}); a DAPPER "
                                 "release must ship one (dapper docs/guides/releasing.md)")
        v = steps[v][0]
        if v in seen:
            raise MigrationError(f"DAPPER's converter steps loop at {v}")
        seen.add(v)
        out.append(v)
    return out


def version_info() -> dict:
    """The vendored versions, and the converter's chain from each archived one to the current one."""
    cur = current()
    chains, problems = {}, []
    for v in versions()[:-1]:
        try:
            chains[v.version] = chain(v.version)
        except MigrationError as exc:
            problems.append(str(exc))
    return {"current": {"version": cur.version, "commit": cur.commit},
            "archived": [{"version": v.version, "commit": v.commit} for v in versions()[:-1]],
            "chains": chains, "problems": problems}


def _required(v: iv.DapperVersion, cls: str) -> frozenset:
    return v._cached(("required", cls), lambda: frozenset(
        s.name for s in v.schema.class_induced_slots(cls) if s.required and s.name != "id"))


def fits(v: iv.DapperVersion, cls: str, oid: str, payload: dict) -> bool:
    """Whether this version could have minted the stored object: the class and every key exist, the required slots
    are there, and its identity reproduces the id."""
    try:
        if not v.has_class(cls) or v.unknown_slots(cls, payload):
            return False
        if _required(v, cls) - {k for k, val in payload.items() if val is not None}:
            return False
        return v.mint_id(cls, payload) == oid
    except Exception:  # noqa: BLE001 — a version's identity code that cannot canonicalize the payload did not mint it
        return False


def minted_under(nodes: list[tuple[str, str, dict]]) -> str | None:
    """The newest vendored version under which every (id, class, payload) fits, or None."""
    for v in reversed(versions()):
        if all(fits(v, cls, oid, payload) for oid, cls, payload in nodes):
            return v.version
    return None


def _groups(v: iv.DapperVersion) -> dict[str, str]:
    """class -> document group key under version v (dapper's DOC_GROUPS)."""
    return {cls: group for group, cls in v.module.DOC_GROUPS.items()}


def _edge_group(cls: str) -> str:
    """`Used` -> `used_edges`, `WasGeneratedBy` -> `was_generated_by_edges`, as dapper names edge groups."""
    return re.sub(r"(?<!^)(?=[A-Z])", "_", cls).lower() + "_edges"


def rewrite_ids(value, mapping: dict[str, str]):
    """Replace every mapped id wherever it occurs in a string (dapper's identity finds references by substring)."""
    if isinstance(value, str):
        if "dapper:" not in value:
            return value
        return ID_IN_TEXT.sub(lambda m: mapping.get(m.group(0), m.group(0)), value)
    if isinstance(value, list):
        return [rewrite_ids(v, mapping) for v in value]
    if isinstance(value, dict):
        return {k: rewrite_ids(v, mapping) for k, v in value.items()}
    return value


def ids_in(value) -> set[str]:
    return set(ID_IN_TEXT.findall(json.dumps(value)))


# --- aliases -----------------------------------------------------------------------------------------------------

def resolve(con, object_id: str, max_hops: int = 10) -> str | None:
    """The id that replaces this one now (following aliases to the newest), or None when it is not replaced."""
    seen, current_id = {object_id}, object_id
    for _ in range(max_hops):
        row = con.execute("SELECT new_id FROM object_id_aliases WHERE old_id = ? ORDER BY created_at DESC, to_version "
                          "DESC LIMIT 1", (current_id,)).fetchone()
        if row is None or row["new_id"] in seen:
            break
        current_id = row["new_id"]
        seen.add(current_id)
    return None if current_id == object_id else current_id


def superseded(con, ids) -> dict[str, str]:
    """{id: the id that replaced it} for the ids that were replaced (one IN query per 500; one hop: a migration
    writes the transitive aliases, so the newest alias of an id already names the current one)."""
    ids = list(dict.fromkeys(i for i in ids if i))
    out: dict[str, tuple[str, str]] = {}
    for n in range(0, len(ids), 500):
        part = ids[n:n + 500]
        for r in con.execute(f"SELECT old_id, new_id, created_at FROM object_id_aliases WHERE old_id IN "
                             f"({','.join('?' * len(part))})", part):
            at = str(r["created_at"])
            if r["old_id"] not in out or at > out[r["old_id"]][1]:
                out[r["old_id"]] = (r["new_id"], at)
    return {k: v[0] for k, v in out.items()}


def supersedes(con, object_id: str) -> list[str]:
    return [r["old_id"] for r in con.execute("SELECT DISTINCT old_id FROM object_id_aliases WHERE new_id = ? "
                                             "ORDER BY old_id", (object_id,))]


def record_versions(con, rows: list[tuple[str, str, str]]) -> None:
    """Record (object id, DAPPER version, source) for objects whose version is not recorded yet."""
    if rows:
        now = _now()
        con.executemany(f"{con.dialect.insert_or_ignore} object_versions (object_id, dapper_version, source, "
                        "recorded_at) VALUES (?, ?, ?, ?)", [(o, v, s, now) for o, v, s in rows])


# --- runs --------------------------------------------------------------------------------------------------------

def _json(value, default=None):
    if value is None or value == "":
        return default
    return json.loads(value) if isinstance(value, (str, bytes)) else value


def _iso(value) -> str | None:
    """A stored UTC timestamp as ISO 8601 with Z."""
    t = _parse(value)
    return t.isoformat().replace("+00:00", "Z") if t else None


def describe(row) -> dict:
    heartbeat = _parse(row["heartbeat_at"])
    active = row["state"] in ("planning", "applying")
    stale = active and (heartbeat is None or datetime.now(timezone.utc) - heartbeat > timedelta(seconds=STALE_SECONDS))
    return {"migration_id": row["migration_id"], "to_version": row["to_version"], "to_commit": row["to_commit"],
            "targets_vendored": row["to_version"] == current().version,
            "state": row["state"], "stalled": stale, "phase": row["phase"], "progress": _json(row["progress"], {}),
            "release_versions": _json(row["release_versions"], {}), "created_by": row["created_by"],
            "created_at": _iso(row["created_at"]), "started_at": _iso(row["started_at"]),
            "finished_at": _iso(row["finished_at"]), "heartbeat_at": heartbeat.isoformat().replace("+00:00", "Z")
            if heartbeat else None,
            "cancel_requested": bool(row["cancel_requested"]), "error": row["error"],
            "plan": _json(row["plan_report"]), "apply": _json(row["apply_report"])}


def get(con, migration_id: str) -> dict | None:
    row = con.execute("SELECT * FROM dapper_migrations WHERE migration_id = ?", (migration_id,)).fetchone()
    return describe(row) if row else None


def runs(con, limit: int = 20) -> list[dict]:
    ids = [r["migration_id"] for r in con.execute(
        "SELECT migration_id FROM dapper_migrations ORDER BY created_at DESC, migration_id DESC LIMIT ?", (limit,))]
    rows = [con.execute("SELECT * FROM dapper_migrations WHERE migration_id = ?", (i,)).fetchone() for i in ids]
    out = []
    for r in rows:
        d = describe(r)
        d["plan"] = _summary(d["plan"])
        d["apply"] = _summary(d["apply"])
        out.append(d)
    return out


def _summary(report: dict | None) -> dict | None:
    """A report's headline numbers (the run list shows these; the run itself has the whole report)."""
    if not report:
        return None
    return {k: report.get(k) for k in ("mode", "ready", "blockers", "totals")}


def _active(con, but: str | None = None) -> dict | None:
    for r in con.execute("SELECT * FROM dapper_migrations WHERE state IN ('planning', 'applying')").fetchall():
        d = describe(r)
        if d["migration_id"] != but and not d["stalled"]:
            return d
    return None


def create(con, by: str | None) -> dict:
    """A new run for the vendored DAPPER, in state `new`. Plan it next."""
    info = version_info()
    if info["problems"]:
        raise MigrationError("; ".join(info["problems"]))
    mid = "mig_" + format(int(time.time() * 1000), "012x")[-12:] + secrets.token_hex(6)
    with con:
        con.execute("INSERT INTO dapper_migrations (migration_id, to_version, to_commit, state, created_by, created_at) "
                    "VALUES (?, ?, ?, 'new', ?, ?)", (mid, info["current"]["version"], info["current"]["commit"],
                                                      by, _now()))
    return get(con, mid)


def request_cancel(con, migration_id: str) -> dict:
    with con:
        con.execute("UPDATE dapper_migrations SET cancel_requested = 1 WHERE migration_id = ? AND state IN "
                    "('planning', 'applying')", (migration_id,))
    run = get(con, migration_id)
    if run is None:
        raise LookupError(f"no migration {migration_id}")
    return run


def _claim(con, migration_id: str, mode: str, release_versions: dict | None) -> dict:
    """Move the run into planning/applying, or refuse. One run is active at a time; a stalled one may be resumed."""
    with con:
        row = con.execute(f"SELECT * FROM dapper_migrations WHERE migration_id = ?{con.dialect.lock_update}",
                          (migration_id,)).fetchone()
        if row is None:
            raise LookupError(f"no migration {migration_id}")
        run = describe(row)
        if run["to_version"] != current().version:
            raise MigrationError(f"{migration_id} migrates to DAPPER {run['to_version']}, but this build vendors "
                                 f"{current().version}; start a new migration")
        other = _active(con, but=migration_id)
        if other is not None:
            raise MigrationError(f"migration {other['migration_id']} is {other['state']}; wait for it, or cancel it")
        if mode == "plan":
            replannable = ("new", "planned", "failed", "cancelled") + (("planning",) if run["stalled"] else ())
            if run["state"] not in replannable or run["apply"] is not None:
                raise MigrationError(f"{migration_id} is {run['state']}; a run is planned before it is applied, and "
                                     "an applied run is not planned again (start a new migration)")
            state = "planning"
        else:
            resumable = run["state"] in ("failed", "cancelled") and run["apply"] is not None
            stalled = run["state"] == "applying" and run["stalled"]
            if not (run["state"] == "planned" or resumable or stalled):
                raise MigrationError(f"{migration_id} is {run['state']}: plan it first (apply runs a planned migration, "
                                     "or resumes one that stopped)")
            plan = run["plan"] or {}
            if not plan.get("ready"):
                raise MigrationError("the plan has blockers to resolve first: " + "; ".join(plan.get("blockers") or []))
            wanted = dict(run["release_versions"] or {})
            wanted.update(release_versions or {})
            missing = sorted(r["collection"] for r in plan.get("object_releases", [])
                             if r.get("outcome") == "successor" and not wanted.get(r["collection"]))
            if missing:
                raise MigrationError("name the successor release version for " + ", ".join(missing)
                                     + " (release_versions: {collection: version}); each gets a new release holding "
                                     "its members' new ids")
            for key, ver in wanted.items():
                if not isinstance(ver, str) or not ver or len(ver) > 64 or not ver.isascii() or " " in ver:
                    raise MigrationError(f"release version for {key} must be a short ASCII string without spaces")
            con.execute("UPDATE dapper_migrations SET release_versions = ? WHERE migration_id = ?",
                        (json.dumps(wanted, sort_keys=True), migration_id))
            state = "applying"
        resuming = state == "applying" and (run["state"] == "applying" or run["apply"] is not None)
        con.execute(f"UPDATE dapper_migrations SET state = ?, cancel_requested = 0, error = NULL, heartbeat_at = ?, "
                    f"started_at = COALESCE(started_at, ?), finished_at = NULL"
                    + ("" if resuming else ", phase = NULL, progress = '{}'") + " WHERE migration_id = ?",
                    (state, _now(), _now(), migration_id))
    return get(con, migration_id)


# --- one run, planning or applying -------------------------------------------------------------------------------

class _Run:
    def __init__(self, con, run: dict, mode: str, progress=None, scan: bool = True):
        self.con, self.mid, self.mode, self.apply = con, run["migration_id"], mode, mode == "apply"
        self.cur = current()
        self.to = self.cur.version
        self.release_versions = run["release_versions"] or {}
        self.plan = run["plan"] or {}
        self.on_progress = progress or (lambda phase, detail: None)
        self.do_scan = scan and not self.apply
        # An apply resumes from the cursor an earlier apply of this run left (it was cancelled, failed, or its
        # process stopped); a first apply starts at the beginning. The cursor records which mode wrote it, so a
        # plan's cursor is never taken for an apply's.
        progress = run["progress"] or {}
        self.cursor = {k: v for k, v in progress.items() if k not in ("counts", "mode")} \
            if self.apply and progress.get("mode") == "apply" else {}
        self.aliases: dict[str, str] = {}       # old -> new, found by this run (planned or written)
        self.alias_from: dict[str, str] = {}    # old -> the version it was minted under
        self.covered: set[str] = set()          # ids the phases accounted for (old and new)
        self.release_records: set[str] = set()  # a results release's own records whose ids change (republish)
        self.blocked: dict[str, str] = {}       # collection -> why
        if self.apply:
            self.blocked.update({b["collection"]: b["reason"] for b in self.plan.get("blocked_collections", [])})
        self.sysdep = {"kind": "migration", "migration_id": self.mid, "name": "DAPPER migration"}
        self.report = {
            "mode": mode, "migration_id": self.mid, "to_version": self.to, "versions": version_info(),
            "releases": [], "claims": {"total": 0, "same": 0, "migrated": 0, "already": 0, "drift": 0,
                                       "render_error": 0, "skipped_blocked": 0, "by_collection": {},
                                       "objects_replaced": {}, "samples": {}},
            "deposits": {"total": 0, "same": 0, "migrated": 0, "cascade": 0, "already": 0, "refused": 0,
                         "skipped_blocked": 0, "from_versions": {}, "by_collection": {}, "objects_replaced": {},
                         "refusals": [], "notes": [], "notes_total": 0},
            "object_releases": [], "scan": None, "aliases_written": 0, "blocked_collections": [],
        }
        self._last_beat = 0.0

    # progress, heartbeat and cancellation
    def beat(self, phase: str, detail: dict | None = None, force: bool = False) -> None:
        self.on_progress(phase, detail or {})
        if not force and time.monotonic() - self._last_beat < 5:
            return
        self._last_beat = time.monotonic()
        with self.con:
            self.con.execute("UPDATE dapper_migrations SET phase = ?, progress = ?, heartbeat_at = ? WHERE "
                             "migration_id = ?", (phase, json.dumps({**self.cursor, "counts": detail or {},
                                                                     "mode": self.mode}, sort_keys=True), _now(), self.mid))
        row = self.con.execute("SELECT cancel_requested FROM dapper_migrations WHERE migration_id = ?",
                               (self.mid,)).fetchone()
        self.con.rollback() if not self.con.dialect.sqlite else None
        if row and row["cancel_requested"]:
            raise Cancelled()

    def sample(self, section: dict, kind: str, item) -> None:
        s = section["samples"].setdefault(kind, [])
        if len(s) < SAMPLES:
            s.append(item)

    def block(self, collection: str | None, reason: str) -> None:
        if collection and collection not in self.blocked:
            self.blocked[collection] = reason

    # aliases
    def known_aliases(self, ids) -> dict[str, str]:
        ids = [i for i in ids if i]
        found = {i: self.aliases[i] for i in ids if i in self.aliases}
        rest = [i for i in ids if i not in found]
        if rest:
            found.update(superseded(self.con, rest))
        return found

    def add_aliases(self, pairs: dict[str, str], from_version: str, reason: str) -> None:
        pairs = {o: n for o, n in pairs.items() if o != n}
        for o, n in pairs.items():
            self.aliases[o] = n
            self.alias_from[o] = from_version
        self.covered |= set(pairs) | set(pairs.values())
        if not self.apply or not pairs:
            return
        now, con = _now(), self.con
        rows = [(o, n, from_version, self.to, reason, self.mid, now) for o, n in sorted(pairs.items())]
        # Earlier aliases that end at an id replaced now also name its replacement, so any old id resolves in one hop.
        olds = sorted(pairs)
        for k in range(0, len(olds), 500):
            part = olds[k:k + 500]
            for r in con.execute(f"SELECT old_id, new_id, from_version FROM object_id_aliases WHERE new_id IN "
                                 f"({','.join('?' * len(part))}) AND to_version <> ?", [*part, self.to]):
                rows.append((r["old_id"], pairs[r["new_id"]], r["from_version"], self.to, "chain", self.mid, now))
        con.executemany(f"{con.dialect.insert_or_ignore} object_id_aliases (old_id, new_id, from_version, to_version, "
                        "reason, migration_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", rows)
        self.report["aliases_written"] += len(rows)

    def store(self, docs: dict[str, dict], index_text: bool = True) -> None:
        """Store documents that are not stored yet, with their references (and text, for current documents)."""
        if not self.apply or not docs:
            return
        con = self.con
        ids = sorted(docs)
        have = set()
        for k in range(0, len(ids), 500):
            part = ids[k:k + 500]
            have |= {r["id"] for r in con.execute(f"SELECT id FROM dapper_objects WHERE id IN "
                                                  f"({','.join('?' * len(part))})", part)}
        new = [(oid, docs[oid]) for oid in ids if oid not in have]
        if not new:
            return
        con.executemany(f"{con.dialect.insert_or_ignore} dapper_objects (id, class_name, identity_profile, payload) "
                        "VALUES (?, ?, ?, ?)", [(oid, cidn.class_of(oid), PROFILE, cidn.canonical(doc))
                                                for oid, doc in new])
        refs = sorted({(oid, ref) for oid, doc in new for ref in dapper_refs(doc)})
        if refs:
            con.executemany(con.dialect.insert_ref, refs)
        if index_text:
            text_index.index_objects(con, [(oid, cidn.class_of(oid), doc) for oid, doc in new])

    def count_replaced(self, section: dict, pairs: dict[str, str]) -> None:
        c = section["objects_replaced"]
        for o, n in pairs.items():
            if o != n:
                cls = cidn.class_of(o) or "?"
                c[cls] = c.get(cls, 0) + 1

    # ------------------------------------------------------------------------------------------- releases (results)
    def phase_releases(self) -> None:
        con, cur = self.con, self.cur
        object_keys = {r["collection_key"] for r in con.execute("SELECT collection_key FROM object_collections")}
        self.release_of_activity: dict[str, list[tuple[str, str]]] = defaultdict(list)
        self.blocked_activities: set[str] = set()
        # Sort the keys, then read each release's document and manifest on its own: MySQL runs out of sort memory
        # when it sorts rows that carry them (error 1038).
        order = [r["release_id"] for r in con.execute(
            "SELECT release_id FROM collection_releases ORDER BY collection_key, version").fetchall()]
        for release_id in order:
            r = con.execute("SELECT r.collection_key, r.version, r.release_id, r.document, r.manifest FROM "
                            "collection_releases r WHERE r.release_id = ?", (release_id,)).fetchone()
            key = r["collection_key"]
            if key in object_keys:
                continue
            problems = []
            for group, records in (_json(r["document"], {}) or {}).items():
                for rec in records if isinstance(records, list) else []:
                    oid = rec.get("id") if isinstance(rec, dict) else None
                    cls = cidn.class_of(oid or "")
                    if not cls:
                        continue
                    payload = {k: v for k, v in rec.items() if k != "id"}
                    try:
                        ok = cur.mint_id(cls, payload) == oid
                    except Exception:  # noqa: BLE001
                        ok = False
                    if not ok:
                        problems.append(f"{oid} mints a different id under DAPPER {self.to}")
                        self.release_records.add(oid)
            acts = [a["activity_id"] for a in con.execute("SELECT activity_id FROM release_mint_contexts WHERE "
                                                         "release_id = ? ORDER BY activity_id", (r["release_id"],))]
            broken = []
            for a in acts:
                self.release_of_activity[a].append((key, r["version"]))
                try:
                    ctx = cserve.mint_context(con, a)
                    if ctx.activity["id"] != a:
                        broken.append(f"mint context {a} now mints Activity {ctx.activity['id']}")
                except Exception as exc:  # noqa: BLE001
                    broken.append(f"mint context {a} cannot be read: {exc}")
            profile = (_json(r["manifest"], {}) or {}).get("manifest", {}).get("dapper_profile") \
                or (_json(r["manifest"], {}) or {}).get("dapper_profile")
            # The release's own records (ResultCollection, Datasets, Files, its publication Activity) are what the
            # release published; rows and mint contexts are keyed by their ids, so they are not re-minted here. When
            # they no longer mint the same ids, the release should be published again from its source under the
            # current DAPPER; its served claims are migrated meanwhile, each one verified on its own. Only a mint
            # context whose Activity changes blocks its claims: they would point at an Activity nothing records.
            outcome = "blocked" if broken else ("republish" if problems else "checked")
            entry = {"collection": key, "version": r["version"], "kind": "results", "dapper_profile": profile,
                     "outcome": outcome, "problems": (broken + problems)[:10]}
            if broken:
                self.blocked_activities |= set(acts)
                self.block(key, f"release {r['version']}: its mint contexts no longer mint their Activities under "
                                f"DAPPER {self.to}; publish it again from its source: " + "; ".join(broken[:3]))
            self.report["releases"].append(entry)
            self.beat("releases", {"collection": key, "version": r["version"]})

    # -------------------------------------------------------------------------------------------- served claims
    def phase_claims(self) -> None:
        con, section = self.con, self.report["claims"]
        acts = [r["activity_id"] for r in con.execute("SELECT DISTINCT activity_id FROM result_claims "
                                                     "ORDER BY activity_id")]
        done = self.cursor.get("claims_activity")
        for n, activity_id in enumerate(acts):
            if done is not None and activity_id <= done:
                continue
            rows = [dict(r) for r in con.execute(
                "SELECT * FROM result_claims WHERE activity_id = ? ORDER BY dataset_id, row_id, edge_kind, group_id, "
                "claim_key", (activity_id,))]
            groups: dict[tuple, list[dict]] = {}
            for rc in rows:
                groups.setdefault((rc["dataset_id"], rc["row_id"], rc["edge_kind"], rc["group_id"]), []).append(rc)
            keys = list(groups)
            for start in range(0, len(keys), GROUPS_PER_COMMIT):
                batch = keys[start:start + GROUPS_PER_COMMIT]
                if self.apply:
                    with con:
                        for k in batch:
                            self._claims_group(activity_id, groups[k])
                else:
                    for k in batch:
                        self._claims_group(activity_id, groups[k])
                self.beat("claims", {"activity": n + 1, "activities": len(acts), "claims": section["total"]})
            self.cursor["claims_activity"] = activity_id
            self.beat("claims", {"activity": n + 1, "activities": len(acts), "claims": section["total"]}, force=True)

    def _collection_stats(self, key: str) -> dict:
        return self.report["claims"]["by_collection"].setdefault(
            key, {"same": 0, "migrated": 0, "already": 0, "drift": 0, "render_error": 0, "skipped_blocked": 0,
                  "from_versions": {}})

    def _claims_group(self, activity_id: str, rcs: list[dict]) -> None:
        con, section = self.con, self.report["claims"]
        section["total"] += len(rcs)
        try:
            ctx = cserve.mint_context(con, activity_id)
            key = ctx.minting["collection"]
        except Exception as exc:  # noqa: BLE001
            section["render_error"] += len(rcs)
            self.sample(section, "render_error", {"claim_id": rcs[0]["claim_id"], "error": str(exc)[:300]})
            return
        stats = self._collection_stats(key)
        if activity_id in self.blocked_activities or key in self.blocked:
            section["skipped_blocked"] += len(rcs)
            stats["skipped_blocked"] += len(rcs)
            return
        already = self.known_aliases([rc["claim_id"] for rc in rcs])
        todo = [rc for rc in rcs if rc["claim_id"] not in already]
        section["already"] += len(rcs) - len(todo)
        stats["already"] += len(rcs) - len(todo)
        if not todo:
            return
        rc0 = todo[0]
        try:
            ds = dataset_ns(con, rc0["dataset_id"])
            if rc0["row_id"] is not None:
                row = get_store(con, [rc0["dataset_id"]]).row(rc0["dataset_id"], rc0["row_id"])
                if row is None:
                    raise cserve.ClaimRenderError(f"row {rc0['row_id']} is gone")
                claims, props, objects = cserve._render_row(con, ctx, ds, row)
            else:
                claims, props, objects = cserve._render_group(con, ctx, ds, rc0["dataset_id"], rc0["edge_kind"],
                                                              rc0["group_id"])
        except Exception as exc:  # noqa: BLE001 — a template the current DAPPER cannot render: reported, left as is
            section["render_error"] += len(todo)
            stats["render_error"] += len(todo)
            self.sample(section, "render_error", {"claim_id": rc0["claim_id"], "collection": key,
                                                  "error": f"{type(exc).__name__}: {str(exc)[:300]}"})
            return
        changed = []
        same_ids = []
        for rc in todo:
            claim = claims.get(rc["claim_key"])
            if claim is None:
                section["render_error"] += 1
                stats["render_error"] += 1
                self.sample(section, "render_error", {"claim_id": rc["claim_id"], "collection": key,
                                                      "error": f"the template no longer renders claim {rc['claim_key']}"})
            elif claim["id"] == rc["claim_id"]:
                section["same"] += 1
                stats["same"] += 1
                same_ids.append(rc["claim_id"])
            else:
                changed.append(rc)
        self.covered |= set(same_ids)
        if self.apply and same_ids:
            record_versions(con, [(i, self.to, "migration") for i in same_ids])
        if not changed:
            return
        explained = self._explain(ctx, claims, objects, {rc["claim_id"] for rc in changed}, key)
        if explained is None:
            section["drift"] += len(changed)
            stats["drift"] += len(changed)
            for rc in changed:
                self.sample(section, "drift", {"claim_id": rc["claim_id"], "collection": key,
                                               "renders": claims[rc["claim_key"]]["id"]})
            return
        from_version, old_docs, pairs = explained
        section["migrated"] += len(changed)
        stats["migrated"] += len(changed)
        stats["from_versions"][from_version] = stats["from_versions"].get(from_version, 0) + len(changed)
        self.count_replaced(section, pairs)
        if self.apply:
            wanted = {rc["claim_key"] for rc in changed}
            new_docs = dict(objects)
            new_docs.update({claims[k]["id"]: claims[k] for k in wanted})
            self.store(new_docs)
            self.store({oid: doc for oid, doc in old_docs.items() if oid in pairs}, index_text=False)
            con.executemany(f"{con.dialect.insert_or_ignore} result_claims ({', '.join(cserve.CLAIM_FIELDS)}) "
                            f"VALUES ({', '.join('?' * len(cserve.CLAIM_FIELDS))})",
                            [(claims[rc["claim_key"]]["id"], activity_id, rc["claim_key"], rc["dataset_id"],
                              rc["row_id"], rc["edge_kind"], rc["group_id"], props[rc["claim_key"]])
                             for rc in changed])
            con.executemany(f"{con.dialect.insert_or_ignore} claims (claim_id, proposition_id, method) VALUES (?, ?, ?)",
                            [(claims[rc["claim_key"]]["id"], props[rc["claim_key"]], key) for rc in changed])
            record_versions(con, [(n, self.to, "migration") for n in new_docs]
                            + [(o, from_version, "migration") for o in pairs])
        self.add_aliases(pairs, from_version, "remint")

    def _explain(self, ctx, claims: dict, objects: dict, recorded: set[str], key: str):
        """(version, the documents as that version mints them, {old id: new id}) when re-minting this render with
        an older vendored version reproduces every recorded claim id; None otherwise."""
        preferred = getattr(self, "_last_explained", {}).get(key)
        candidates = [v for v in reversed(versions()[:-1])]
        if preferred:
            candidates.sort(key=lambda v: v.version != preferred)
        for v in candidates:
            groups = _groups(v)
            doc: dict[str, list] = defaultdict(list)
            try:
                for c in claims.values():
                    doc[groups["Claim"]].append(deepcopy(c))
                for oid, d in objects.items():  # the render's data-plane objects: {id: document}
                    doc[groups[cidn.class_of(oid)]].append(deepcopy(d))
                mapping = v.module.assign_ids(dict(doc), v.schema)
            except Exception:  # noqa: BLE001 — this version cannot mint the render: not the version it was served under
                continue
            # mapping: {id under the current DAPPER: id under v}. Every recorded claim must be one v mints here.
            minted = {mapping.get(c["id"], c["id"]) for c in claims.values()}
            if not recorded <= minted:
                continue
            old_docs = {rec["id"]: rec for records in doc.values() for rec in records}
            pairs = {old: new for new, old in mapping.items() if old != new}
            self._last_explained = {**getattr(self, "_last_explained", {}), key: v.version}
            return v.version, old_docs, pairs
        return None

    # ------------------------------------------------------------------------------------------------- deposits
    def phase_deposits(self) -> None:
        con, section = self.con, self.report["deposits"]
        done = self.cursor.get("deposits")
        rows = con.execute("SELECT deposit_id, received_at, collection_key, release_version, dapper_version FROM "
                           "deposits WHERE migration_id IS NULL ORDER BY received_at, deposit_id").fetchall()
        # Deposits already converted to this version (by this run before it stopped, or by an earlier run).
        self.converted = {r["migrated_from"] for r in con.execute(
            "SELECT migrated_from FROM deposits WHERE migrated_from IS NOT NULL AND dapper_version = ?", (self.to,))}
        for n, d in enumerate(rows):
            position = f"{d['received_at']}|{d['deposit_id']}"
            if done is not None and position <= done:
                continue
            if self.apply:
                with con:
                    self._deposit(dict(d))
            else:
                self._deposit(dict(d))
            self.cursor["deposits"] = position
            self.beat("deposits", {"deposit": n + 1, "deposits": len(rows)})
        self.beat("deposits", {"deposit": len(rows), "deposits": len(rows)}, force=True)

    def _deposit_stats(self, key: str | None) -> dict:
        return self.report["deposits"]["by_collection"].setdefault(
            key or "(no collection)", {"same": 0, "migrated": 0, "cascade": 0, "already": 0, "refused": 0,
                                       "skipped_blocked": 0})

    def _refuse(self, d: dict, problems: list[str]) -> None:
        section = self.report["deposits"]
        section["refused"] += 1
        self._deposit_stats(d["collection_key"])["refused"] += 1
        if len(section["refusals"]) < MAX_LISTED:
            section["refusals"].append({"deposit_id": d["deposit_id"], "collection": d["collection_key"],
                                        "problems": problems[:20]})
        self.block(d["collection_key"], f"deposit {d['deposit_id']} cannot be converted (see refusals)")

    def _deposit(self, d: dict) -> None:
        con, section = self.con, self.report["deposits"]
        section["total"] += 1
        stats = self._deposit_stats(d["collection_key"])
        nodes = sorted(((r["id"], r["class_name"], r["identity_profile"], json.loads(r["payload"])) for r in con.execute(
            "SELECT o.id, o.class_name, o.identity_profile, o.payload FROM deposit_objects x JOIN dapper_objects o "
            "ON o.id = x.object_id WHERE x.deposit_id = ?", (d["deposit_id"],))), key=lambda n: n[0])  # sorted here, not by MySQL
        edges = [(r["class_name"], json.loads(r["payload"])) for r in con.execute(
            "SELECT class_name, payload FROM deposit_edges WHERE deposit_id = ? ORDER BY seq", (d["deposit_id"],))]
        if not nodes:
            section["same"] += 1
            stats["same"] += 1
            return
        if d["deposit_id"] in self.converted:
            section["already"] += 1
            stats["already"] += 1
            return
        if d["collection_key"] in self.blocked and self.apply:
            section["skipped_blocked"] += 1
            stats["skipped_blocked"] += 1
            return
        own = [oid for oid, *_ in nodes]
        others = [n for n in nodes if n[2] != PROFILE]
        if others:
            return self._refuse(d, [f"{oid} has identity profile {p}, not {PROFILE}" for oid, _, p, _ in others[:10]])
        replaced = self.known_aliases(own)
        if len(replaced) == len(own):
            section["already"] += 1
            stats["already"] += 1
            self.covered |= set(own) | set(replaced.values())
            return
        plain = [(oid, cls, {k: v for k, v in p.items() if k not in ("id", "class_name")}) for oid, cls, _, p in nodes]
        from_version = d["dapper_version"] if d["dapper_version"] and version(d["dapper_version"]) else \
            minted_under(plain)
        if from_version is None:
            return self._refuse(d, ["no vendored DAPPER version mints these objects at their ids (they may have "
                                    "been minted by a DAPPER version that was never vendored here)"])
        refs = set()
        for _, _, _, p in nodes:
            refs |= ids_in(p)
        for _, e in edges:
            refs |= ids_in(e)
        outside = self.known_aliases(sorted(refs - set(own)))
        if from_version == self.to and not outside:
            section["same"] += 1
            stats["same"] += 1
            self.covered |= set(own)
            if self.apply:
                record_versions(con, [(oid, self.to, "migration") for oid in own])
            return
        try:
            steps = chain(from_version)
        except MigrationError as exc:
            return self._refuse(d, [str(exc)])
        groups = _groups(version(from_version))
        doc: dict[str, list] = defaultdict(list)
        for oid, cls, p in plain:
            if cls not in groups:
                return self._refuse(d, [f"{oid}: DAPPER {from_version} has no document group for {cls}"])
            doc[groups[cls]].append({"id": oid, **p})
        for cls, e in edges:
            doc[_edge_group(cls)].append(dict(e))
        doc = rewrite_ids(dict(doc), outside)
        # References to records outside this deposit (repository claims an account cites, Files described elsewhere)
        # are declared the way DAPPER documents declare them, so its content checks accept them as external.
        external = sorted(ids_in(doc) - {r["id"] for rs in doc.values() if isinstance(rs, list)
                                         for r in rs if isinstance(r, dict) and "id" in r})
        if external:
            doc["_external"] = external
        conv = converter()
        try:
            new_doc, idmap, notes = conv.migrate(doc, from_version)
        except conv.Refusal as refusal:
            return self._refuse(d, [str(p) for p in refusal.problems])
        except Exception as exc:  # noqa: BLE001 — the converter failed on this document: listed, never half-applied
            return self._refuse(d, [f"the converter failed: {type(exc).__name__}: {str(exc)[:500]}"])
        try:
            prepared, new_edges = self._validated(new_doc)
        except dval.Invalid as exc:
            return self._refuse(d, [f"the converted document is not valid DAPPER {self.to}: {exc}"])
        pairs = {o: n for o, n in idmap.items() if o != n}
        kind = "migrated" if steps else "cascade"
        section[kind] += 1
        stats[kind] += 1
        fv = section["from_versions"]
        fv[from_version] = fv.get(from_version, 0) + 1
        section["notes_total"] += len(notes)
        for note in notes:
            if len(section["notes"]) < MAX_LISTED:
                section["notes"].append({"deposit_id": d["deposit_id"], "collection": d["collection_key"],
                                         "note": note})
        self.count_replaced(section, pairs)
        if self.apply:
            self._write_deposit(d, prepared, new_edges, pairs, from_version)
        self.add_aliases(pairs, from_version, "convert" if steps else "cascade")
        self.covered |= set(own) | {p["id"] for p in prepared}

    def _validated(self, document: dict) -> tuple[list[dict], list[tuple[str, dict]]]:
        nodes, edges = dval.document_items({k: v for k, v in document.items() if v and not k.startswith("_")})
        prepared = []
        for expected, node in nodes:
            oid, cls, doc = dval.validate_node(node, expected)
            prepared.append({"id": oid, "class_name": cls, "document": doc})
        return prepared, [(cls, dval.validate_edge(cls, e)) for cls, e in edges]

    def _write_deposit(self, d: dict, prepared: list[dict], edges, pairs: dict[str, str], from_version: str) -> None:
        """Store a converted document as a deposit by this run, and move it into the open releases its old ids
        were members of."""
        con = self.con
        docs = {p["id"]: p["document"] for p in prepared}
        existed = set()
        ids = sorted(docs)
        for k in range(0, len(ids), 500):
            part = ids[k:k + 500]
            existed |= {r["id"] for r in con.execute(f"SELECT id FROM dapper_objects WHERE id IN "
                                                     f"({','.join('?' * len(part))})", part)}
        self.store(docs)
        claims = [(p["id"], p["document"].get("proposition", "")) for p in prepared if p["class_name"] == "Claim"]
        if claims:
            con.executemany(f"{con.dialect.insert_or_ignore} claims (claim_id, proposition_id, method) VALUES (?, ?, ?)",
                            [(c, prop, "") for c, prop in claims])
        target = None
        if d["collection_key"]:
            target = self._open_release_for(d["collection_key"])
        deposit_id = api_keys.record_deposit(
            con, self.sysdep, [{"id": oid, "status": "exists" if oid in existed else "created"} for oid in ids], edges,
            d["collection_key"], target)
        con.execute("UPDATE deposits SET dapper_version = ?, migration_id = ?, migrated_from = ? WHERE deposit_id = ?",
                    (self.to, self.mid, d["deposit_id"], deposit_id))
        record_versions(con, [(oid, self.to, "migration") for oid in ids]
                        + [(o, from_version, "migration") for o in pairs])
        # Open releases holding the old ids now hold the new ones (an open release is not published).
        olds = sorted(pairs)
        for k in range(0, len(olds), 500):
            part = olds[k:k + 500]
            for r in con.execute(
                    "SELECT m.collection_key, m.version, m.object_id FROM release_objects m JOIN object_releases s ON "
                    "s.collection_key = m.collection_key AND s.version = m.version AND s.state = 'open' WHERE "
                    f"m.object_id IN ({','.join('?' * len(part))})", part).fetchall():
                defn = cobjects.definition(con, r["collection_key"])
                new_id = pairs[r["object_id"]]
                cobjects.add_objects(con, r["collection_key"], r["version"], defn or {"manifest": {}}, deposit_id,
                                     [{"id": new_id, "class_name": cidn.class_of(new_id), "document": docs[new_id]}])
                con.execute("DELETE FROM release_object_fields WHERE collection_key = ? AND version = ? AND "
                            "object_id = ?", (r["collection_key"], r["version"], r["object_id"]))
                con.execute("DELETE FROM release_objects WHERE collection_key = ? AND version = ? AND object_id = ?",
                            (r["collection_key"], r["version"], r["object_id"]))

    def _open_release_for(self, key: str) -> str | None:
        """The release a migrated deposit is recorded into: the successor this run builds, else None."""
        return self.release_versions.get(key)

    # ------------------------------------------------------------------------------------------ object releases
    def phase_object_releases(self) -> None:
        con = self.con
        for c in con.execute("SELECT o.collection_key, c.current_release_id FROM object_collections o LEFT JOIN "
                             "collections c ON c.collection_key = o.collection_key ORDER BY o.collection_key").fetchall():
            key = c["collection_key"]
            rel = None
            if c["current_release_id"]:
                rel = con.execute("SELECT version, state FROM object_releases WHERE collection_key = ? AND "
                                  "release_id = ?", (key, c["current_release_id"])).fetchone()
            opened = [r["version"] for r in con.execute("SELECT version FROM object_releases WHERE collection_key = ? "
                                                        "AND state = 'open' ORDER BY version", (key,))]
            entry = {"collection": key, "kind": "objects", "current": rel["version"] if rel else None,
                     "open_releases": opened}
            if opened:
                held = [r["object_id"] for r in con.execute(
                    f"SELECT object_id FROM release_objects WHERE collection_key = ? AND version IN "
                    f"({','.join('?' * len(opened))})", [key, *opened])]
                entry["open_members_replaced"] = len(self.known_aliases(held)) if not self.apply else None
            if key in self.blocked:
                entry.update(outcome="blocked", reason=self.blocked[key])
                self.report["object_releases"].append(entry)
                if self.apply and rel:
                    self._record_collection(key, rel["version"], "blocked", None, self.blocked[key])
                continue
            if rel is None:
                entry.update(outcome="no_closed_release")
                self.report["object_releases"].append(entry)
                continue
            members = [(r["object_id"], r["class_name"], r["deposit_id"]) for r in con.execute(
                "SELECT object_id, class_name, deposit_id FROM release_objects WHERE collection_key = ? AND version = ? "
                "ORDER BY object_id", (key, rel["version"]))]
            moved = self.known_aliases([m[0] for m in members])
            entry.update(members=len(members), members_replaced=len(moved))
            if not moved:
                entry.update(outcome="unchanged")
                self.report["object_releases"].append(entry)
                if self.apply:
                    self._record_collection(key, rel["version"], "unchanged", None, None)
                continue
            successor = self.release_versions.get(key)
            entry.update(outcome="successor", successor_version=successor, needs_version=not successor)
            self.report["object_releases"].append(entry)
            if self.apply:
                self._successor(key, rel["version"], successor, members, moved)
            self.beat("object_releases", {"collection": key})

    def _record_collection(self, key, ver, outcome, successor, detail) -> None:
        with self.con:
            self.con.execute(f"{self.con.dialect.insert_or_replace} collection_dapper_versions (collection_key, version, "
                             "dapper_version, outcome, successor_version, migration_id, detail, recorded_at) VALUES "
                             "(?, ?, ?, ?, ?, ?, ?, ?)", (key, ver, self.to, outcome, successor, self.mid, detail, _now()))

    def _successor(self, key: str, old_version: str, successor: str, members, moved: dict[str, str]) -> None:
        """Open, fill and close the successor release (each step resumable: opening or closing it again is a no-op,
        and members are inserted or ignored)."""
        con = self.con
        state = con.execute("SELECT state FROM object_releases WHERE collection_key = ? AND version = ?",
                            (key, successor)).fetchone()
        if state is None or state["state"] == "open":
            cobjects.open_release(con, self.sysdep, key, successor)
            with con:
                row = con.execute("SELECT definition FROM object_releases WHERE collection_key = ? AND version = ?",
                                  (key, successor)).fetchone()
                defn = json.loads(row["definition"])
                defn.setdefault("manifest", {})["dapper_profile"] = self.to
                defn["dapper_migration"] = {"migration_id": self.mid, "from_release": old_version,
                                            "to_version": self.to}
                con.execute("UPDATE object_releases SET definition = ? WHERE collection_key = ? AND version = ?",
                            (json.dumps(defn), key, successor))
            new_ids = sorted(set(moved.values()))
            by_new: dict[str, str] = {}
            for k in range(0, len(new_ids), 500):
                part = new_ids[k:k + 500]
                for r in con.execute(f"SELECT x.object_id, x.deposit_id FROM deposit_objects x JOIN deposits p ON "
                                     f"p.deposit_id = x.deposit_id WHERE p.migration_id IS NOT NULL AND x.object_id IN "
                                     f"({','.join('?' * len(part))}) ORDER BY p.received_at", part):
                    by_new[r["object_id"]] = r["deposit_id"]
            items_by_deposit: dict[str, list] = defaultdict(list)
            for oid, cls, dep in members:
                nid = moved.get(oid, oid)
                items_by_deposit[by_new.get(nid, dep)].append(nid)
            for dep, ids in sorted(items_by_deposit.items()):
                for k in range(0, len(ids), 500):
                    part = ids[k:k + 500]
                    docs = {r["id"]: json.loads(r["payload"]) for r in con.execute(
                        f"SELECT id, payload FROM dapper_objects WHERE id IN ({','.join('?' * len(part))})", part)}
                    with con:
                        cobjects.add_objects(con, key, successor, defn, dep,
                                             [{"id": i, "class_name": cidn.class_of(i), "document": docs.get(i, {})}
                                              for i in part])
                    self.beat("object_releases", {"collection": key, "successor": successor})
            cobjects.close_release(con, self.sysdep, key, successor)
        self._record_collection(key, old_version, "migrated", successor, f"{len(moved)} members replaced")

    # -------------------------------------------------------------------------------------------------- scan
    def phase_scan(self) -> None:
        con, cur = self.con, self.cur
        out = {"objects": 0, "same": 0, "covered": 0, "replaced": 0, "republish": 0, "other_profile": 0,
               "uncovered": {}, "invalid": {}, "samples": []}
        last = ""
        while True:
            rows = con.execute("SELECT id, class_name, identity_profile, payload FROM dapper_objects WHERE id > ? "
                               "ORDER BY id LIMIT ?", (last, SCAN_BATCH)).fetchall()
            if not rows:
                break
            replaced = self.known_aliases([r["id"] for r in rows])  # an earlier migration already replaced these
            for r in rows:
                out["objects"] += 1
                oid = r["id"]
                if r["identity_profile"] != PROFILE:
                    out["other_profile"] += 1
                    continue
                if oid in self.covered:
                    out["covered"] += 1
                    continue
                if oid in replaced:
                    out["replaced"] += 1
                    continue
                if oid in self.release_records:
                    out["republish"] += 1
                    continue
                cls = cidn.class_of(oid) or r["class_name"]
                payload = {k: v for k, v in json.loads(r["payload"]).items() if k not in ("id", "class_name")}
                try:
                    same = cur.mint_id(cls, payload) == oid
                except Exception:  # noqa: BLE001
                    out["invalid"][cls] = out["invalid"].get(cls, 0) + 1
                    continue
                if same:
                    out["same"] += 1
                else:
                    out["uncovered"][cls] = out["uncovered"].get(cls, 0) + 1
                    if len(out["samples"]) < SAMPLES:
                        out["samples"].append(oid)
            last = rows[-1]["id"]
            self.beat("scan", {"objects": out["objects"]})
        self.report["scan"] = out

    # -------------------------------------------------------------------------------------------------- run
    def run(self) -> dict:
        self.phase_releases()
        self.phase_claims()
        self.phase_deposits()
        self.phase_object_releases()
        if self.do_scan:
            self.phase_scan()
        return self.finish()

    def finish(self) -> dict:
        r = self.report
        r["blocked_collections"] = [{"collection": k, "reason": v} for k, v in sorted(self.blocked.items())]
        blockers = list(r["versions"]["problems"])
        # Inputs apply needs: the successor release version of each object collection that gets one.
        r["needs_release_versions"] = sorted(e["collection"] for e in r["object_releases"] if e.get("needs_version"))
        # Plan readiness: a run can be applied when the converter chain is complete. Successor versions are given at
        # apply time; blocked collections are skipped, and listed.
        r["warnings"] = [f"{e['collection']} {e['version']}: publish this release again from its source under "
                         f"DAPPER {self.to} (" + "; ".join(e["problems"][:2]) + ")"
                         for e in r["releases"] if e["outcome"] == "republish"]
        r["blockers"] = blockers
        r["ready"] = not r["versions"]["problems"]
        r["totals"] = {
            "claims_migrated": r["claims"]["migrated"], "claims_drift": r["claims"]["drift"],
            "claims_render_error": r["claims"]["render_error"], "deposits_migrated": r["deposits"]["migrated"]
            + r["deposits"]["cascade"], "deposits_refused": r["deposits"]["refused"],
            "ids_replaced": len(self.aliases), "blocked_collections": len(self.blocked),
            "successor_releases": sum(1 for e in r["object_releases"] if e.get("outcome") == "successor"),
            "uncovered": sum((r["scan"] or {}).get("uncovered", {}).values()) if r["scan"] else None,
        }
        if self.apply:
            for e in r["releases"]:
                if e["kind"] == "results" and e["outcome"] == "checked":
                    stats = r["claims"]["by_collection"].get(e["collection"], {})
                    outcome = "migrated" if stats.get("migrated") else "unchanged"
                    self._record_collection(e["collection"], e["version"], outcome, None, None)
                if e["kind"] == "results" and e["outcome"] in ("blocked", "republish"):
                    self._record_collection(e["collection"], e["version"], e["outcome"] if e["outcome"] == "blocked"
                                            else ("migrated" if r["claims"]["by_collection"].get(e["collection"], {})
                                                  .get("migrated") else "unchanged"),
                                            None, "; ".join(e["problems"][:3]))
        return r


def _execute(migration_id: str, mode: str, *, release_versions=None, scan=True, progress=None, path=None,
             claimed: bool = False) -> dict:
    """Plan or apply a run in this thread, on its own connection. Returns the run as it ends. `claimed`: the caller
    already moved the run into planning/applying (start())."""
    con = db.connect(path)
    try:
        run = get(con, migration_id) if claimed else _claim(con, migration_id, mode, release_versions)
        worker = _Run(con, run, mode, progress, scan=scan)
        try:
            report = worker.run()
        except Cancelled:
            _end(con, migration_id, mode, "cancelled", worker.report, None, worker.cursor)
            return get(con, migration_id)
        except Exception as exc:  # noqa: BLE001 — recorded on the run; an apply resumes from its cursor
            try:
                con.rollback()
            except Exception:  # noqa: BLE001
                pass
            _end(con, migration_id, mode, "failed", worker.report, f"{type(exc).__name__}: {exc}", worker.cursor)
            raise
        _end(con, migration_id, mode, "planned" if mode == "plan" else "applied", report, None, worker.cursor)
        return get(con, migration_id)
    finally:
        con.close()


def _end(con, migration_id, mode, state, report, error, cursor) -> None:
    column = "plan_report" if mode == "plan" else "apply_report"
    with con:
        con.execute(f"UPDATE dapper_migrations SET state = ?, {column} = ?, error = ?, progress = ?, finished_at = ?, "
                    "heartbeat_at = ? WHERE migration_id = ?",
                    (state, json.dumps(report, sort_keys=True, default=str), error,
                     json.dumps({**(cursor or {}), "mode": mode}, sort_keys=True), _now(), _now(), migration_id))


def plan(migration_id: str, *, scan: bool = True, progress=None, path=None) -> dict:
    """Plan (dry run) a migration: the report of what applying it would do. Writes only the run's own row."""
    return _execute(migration_id, "plan", scan=scan, progress=progress, path=path)


def apply(migration_id: str, *, release_versions: dict | None = None, progress=None, path=None) -> dict:
    """Apply a planned migration, or resume one that stopped."""
    return _execute(migration_id, "apply", release_versions=release_versions, progress=progress, path=path)


_threads: dict[str, threading.Thread] = {}
_threads_lock = threading.Lock()


def start(migration_id: str, mode: str, **kwargs) -> dict:
    """Plan or apply in a background thread of this process (the admin API). The run is claimed here first, so a
    refusal is the caller's error; progress is read from the run's row afterwards. A run whose process stops (a
    redeploy) is left `stalled`; apply it again to resume."""
    con = db.connect(kwargs.get("path"))
    try:
        _claim(con, migration_id, mode, kwargs.pop("release_versions", None))
    finally:
        con.close()

    def work():
        try:
            _execute(migration_id, mode, claimed=True, **kwargs)
        except Exception:  # noqa: BLE001 — recorded on the run by _execute
            pass
        finally:
            with _threads_lock:
                _threads.pop(migration_id, None)

    with _threads_lock:
        t = threading.Thread(target=work, name=f"dapper-migration-{migration_id}", daemon=True)
        _threads[migration_id] = t
        t.start()
    con = db.connect(kwargs.get("path"))
    try:
        return get(con, migration_id)
    finally:
        con.close()


def wait(migration_id: str, timeout: float | None = None) -> None:
    """Wait for a run started in this process (tests)."""
    with _threads_lock:
        t = _threads.get(migration_id)
    if t is not None:
        t.join(timeout)


def overview(con) -> dict:
    """What the DAPPER versions page shows: the vendored versions, objects by recorded version, every collection's
    latest migration outcome, deposits by version, aliases, and the recent runs."""
    by_version = {r["dapper_version"]: int(r["n"]) for r in con.execute(
        "SELECT dapper_version, COUNT(*) AS n FROM object_versions GROUP BY dapper_version")}
    collections = [dict(r) for r in con.execute(
        "SELECT c.collection_key, c.version, c.dapper_version, c.outcome, c.successor_version, c.migration_id, "
        "c.detail, c.recorded_at FROM collection_dapper_versions c ORDER BY c.collection_key, c.version, "
        "c.dapper_version")]
    for c in collections:
        c["recorded_at"] = _iso(c["recorded_at"])
    aliases = con.execute("SELECT COUNT(*) AS n FROM object_id_aliases").fetchone()["n"]
    deposits = {str(r["v"]): int(r["n"]) for r in con.execute(
        "SELECT COALESCE(dapper_version, 'unrecorded') AS v, COUNT(*) AS n FROM deposits GROUP BY "
        "COALESCE(dapper_version, 'unrecorded')")}
    return {"versions": version_info(), "objects_by_version": by_version, "aliases": int(aliases),
            "deposits_by_version": deposits, "collections": collections, "runs": runs(con)}
