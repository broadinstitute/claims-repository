#!/usr/bin/env python3
"""Migrate everything the repository stores to the vendored DAPPER version: plan, review, apply.

This is the command-line face of service/dapper_migration.py; the admin console's "DAPPER versions" page drives the
same runs. Read docs/dapper-version-migration.md first: it explains what a migration does to served claims,
deposits and object releases, and the order of operations around a deploy.

    # what the store holds, by DAPPER version, and the recent runs
    .venv/bin/python scripts/dapper_migrate.py status --db scratch.db

    # start a run and plan it (a dry run: only the run's own row is written)
    .venv/bin/python scripts/dapper_migrate.py plan --db scratch.db [--no-scan] [--report plan.json]

    # read a run's report again
    .venv/bin/python scripts/dapper_migrate.py show mig_... --db scratch.db [--json]

    # apply it (resumes a run that stopped); name the successor release of each object collection the plan lists
    .venv/bin/python scripts/dapper_migrate.py apply mig_... --db scratch.db --release-version reveal-results=2026.12.1

    # ask a running run (in the API, say) to stop after its current batch
    .venv/bin/python scripts/dapper_migrate.py cancel mig_... --db scratch.db

Database: a SQLite file (--db) unless CLAIMS_MYSQL_HOST is set. On MySQL, `apply` also needs --confirm-mysql,
because that is a deployment's live database: apply to each (QA, prod) once, after its plan was reviewed.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))


def _connect(args):
    from service import db

    if not os.environ.get("CLAIMS_MYSQL_HOST") and not args.db:
        raise SystemExit("--db is required unless CLAIMS_MYSQL_HOST is set")
    return db.connect(args.db)


def _progress():
    last = [0.0]

    def show(phase, detail):
        if time.monotonic() - last[0] >= 2:
            last[0] = time.monotonic()
            print(f"  {phase}: " + ", ".join(f"{k} {v}" for k, v in detail.items()), file=sys.stderr, flush=True)
    return show


def _n(x) -> str:
    return f"{x:,}" if isinstance(x, int) else str(x)


def summary(report: dict) -> str:
    """A report as an operator reads it."""
    out = []
    v = report["versions"]
    out.append(f"{report['mode'].upper()} {report['migration_id']}: to DAPPER {report['to_version']} "
               f"(archived: {', '.join(a['version'] for a in v['archived']) or 'none'})")
    for p in v["problems"]:
        out.append(f"  ! {p}")
    c = report["claims"]
    out.append(f"\nServed collection claims: {_n(c['total'])}")
    out.append(f"  same {_n(c['same'])} · migrated {_n(c['migrated'])} · already migrated {_n(c['already'])} · "
               f"drift {_n(c['drift'])} · cannot render {_n(c['render_error'])} · skipped (blocked) "
               f"{_n(c['skipped_blocked'])}")
    for key, s in sorted(c["by_collection"].items()):
        fv = ", ".join(f"{k}: {_n(n)}" for k, n in sorted(s["from_versions"].items()))
        out.append(f"  {key}: same {_n(s['same'])}, migrated {_n(s['migrated'])}" + (f" (from {fv})" if fv else "")
                   + (f", drift {_n(s['drift'])}" if s["drift"] else "")
                   + (f", cannot render {_n(s['render_error'])}" if s["render_error"] else ""))
    if c["objects_replaced"]:
        out.append("  ids replaced: " + ", ".join(f"{k} {_n(n)}" for k, n in sorted(c["objects_replaced"].items())))
    for kind, items in sorted(c["samples"].items()):
        out.append(f"  e.g. {kind}: {json.dumps(items[0])}")
    d = report["deposits"]
    out.append(f"\nDeposits: {_n(d['total'])}")
    out.append(f"  same {_n(d['same'])} · converted {_n(d['migrated'])} · re-minted for replaced references "
               f"{_n(d['cascade'])} · already {_n(d['already'])} · refused {_n(d['refused'])} · skipped (blocked) "
               f"{_n(d['skipped_blocked'])}")
    if d["from_versions"]:
        out.append("  written for: " + ", ".join(f"{k} {_n(n)}" for k, n in sorted(d["from_versions"].items())))
    if d["objects_replaced"]:
        out.append("  ids replaced: " + ", ".join(f"{k} {_n(n)}" for k, n in sorted(d["objects_replaced"].items())))
    for r in d["refusals"][:20]:
        out.append(f"  refused {r['deposit_id']} ({r['collection'] or 'no collection'}):")
        out += [f"    - {p}" for p in r["problems"][:5]]
    if d["notes_total"]:
        out.append(f"  converter notes to confirm: {_n(d['notes_total'])}")
        out += [f"    - {n['deposit_id']}: {n['note']}" for n in d["notes"][:10]]
    out.append("\nCollection releases:")
    for e in report["releases"]:
        out.append(f"  {e['collection']} {e['version']} (results, DAPPER {e.get('dapper_profile')}): {e['outcome']}"
                   + "".join(f"\n    - {p}" for p in e["problems"][:3]))
    for e in report["object_releases"]:
        line = f"  {e['collection']} (objects, current {e.get('current')}): {e['outcome']}"
        if e.get("outcome") == "successor":
            line += (f": {_n(e['members_replaced'])} of {_n(e['members'])} members replaced; successor release "
                     + (e.get("successor_version") or "NOT NAMED (--release-version KEY=VERSION)"))
        if e.get("open_members_replaced"):
            line += f"; open release(s) {', '.join(e['open_releases'])}: {_n(e['open_members_replaced'])} members " \
                    "replaced in place"
        if e.get("reason"):
            line += f": {e['reason']}"
        out.append(line)
    for b in report["blocked_collections"]:
        out.append(f"  blocked {b['collection']}: {b['reason']}")
    s = report.get("scan")
    if s:
        out.append(f"\nScan: {_n(s['objects'])} stored objects; {_n(s['covered'])} covered above, "
                   f"{_n(s.get('replaced', 0))} replaced by an earlier migration, {_n(s.get('republish', 0))} records "
                   f"of releases to publish again, {_n(s['same'])} keep "
                   f"their ids, {_n(s['other_profile'])} not DAPPER-ID-1, uncovered "
                   f"{_n(sum(s['uncovered'].values()))}" + (f" {s['uncovered']}" if s["uncovered"] else "")
                   + (f", cannot be minted {s['invalid']}" if s["invalid"] else ""))
    out.append(f"\nAliases written: {_n(report['aliases_written'])}" if report["mode"] == "apply" else "")
    if report.get("needs_release_versions"):
        out.append("apply needs: --release-version " + " --release-version ".join(
            f"{k}=VERSION" for k in report["needs_release_versions"]))
    for w in report.get("warnings") or []:
        out.append(f"warning: {w}")
    out.append(("READY to apply" if report["ready"] else "NOT READY") + "".join(f"\n  - {b}" for b in report["blockers"]))
    return "\n".join(x for x in out if x is not None)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("status", "plan", "show", "apply", "cancel"):
        p = sub.add_parser(name)
        p.add_argument("--db", help="SQLite database file (required unless CLAIMS_MYSQL_HOST is set)")
        if name in ("show", "apply", "cancel"):
            p.add_argument("migration_id")
        if name == "plan":
            p.add_argument("--no-scan", action="store_true", help="skip the scan of every stored object")
        if name in ("plan", "apply", "show"):
            p.add_argument("--report", type=Path, help="also write the report as JSON to this file")
            p.add_argument("--json", action="store_true", help="print the report as JSON")
        if name == "apply":
            p.add_argument("--release-version", action="append", default=[], metavar="COLLECTION=VERSION",
                           help="the successor release of an object collection (repeatable)")
            p.add_argument("--confirm-mysql", action="store_true", help="allow apply on MySQL")
    args = parser.parse_args(argv)
    from service import dapper_migration as dmig

    con = _connect(args)
    try:
        if args.command == "status":
            print(json.dumps(dmig.overview(con), indent=2, default=str))
            return 0
        if args.command == "cancel":
            print(json.dumps(dmig.request_cancel(con, args.migration_id), indent=2, default=str))
            return 0
        if args.command == "plan":
            run = dmig.create(con, os.environ.get("USER") or "scripts/dapper_migrate.py")
            print(f"planning {run['migration_id']} (to DAPPER {run['to_version']})", file=sys.stderr)
            run = dmig.plan(run["migration_id"], scan=not args.no_scan, progress=_progress(), path=args.db)
            report = run["plan"]
        elif args.command == "apply":
            if os.environ.get("CLAIMS_MYSQL_HOST") and not args.confirm_mysql:
                raise SystemExit("apply on MySQL needs --confirm-mysql: that is a deployment's live database")
            versions = {}
            for item in args.release_version:
                key, sep, ver = item.partition("=")
                if not sep or not key or not ver:
                    raise SystemExit(f"--release-version takes COLLECTION=VERSION, not {item!r}")
                versions[key] = ver
            try:
                run = dmig.apply(args.migration_id, release_versions=versions, progress=_progress(), path=args.db)
            except dmig.MigrationError as exc:
                raise SystemExit(str(exc))
            report = run["apply"]
        else:
            run = dmig.get(con, args.migration_id)
            if run is None:
                raise SystemExit(f"no migration {args.migration_id}")
            report = run["apply"] or run["plan"]
            print(f"{run['migration_id']}: {run['state']}" + (" (stalled)" if run["stalled"] else "")
                  + (f", error: {run['error']}" if run["error"] else ""), file=sys.stderr)
            if report is None:
                return 0
        if args.report:
            args.report.write_text(json.dumps(report, indent=2, default=str) + "\n")
        print(json.dumps(report, indent=2, default=str) if args.json else summary(report))
        return 0 if report["ready"] else 1
    finally:
        con.close()


if __name__ == "__main__":
    sys.exit(main())
