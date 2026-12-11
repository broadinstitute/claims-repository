#!/usr/bin/env python3
"""Place stored objects that no collection holds into an open release of an object collection. Dry run by default.

Every object belongs to a collection (docs/prefixes.md). Deposits made before that rule named no collection;
their objects are "uncollected": deposited with no collection and a member of no object release since. This
script makes them members of a named collection's open release, as a deposit into it would have, under the same
rules: each object's CURIEs must use a prefix the collection declares (or a reserved DAPPER one). Objects that do
not are reported and left out; `--prefix` declares prefixes on the collection first, as a deposit's `prefixes`
would. Each object keeps the deposit that first stored it. Nothing in a stored document changes.

    .venv/bin/python scripts/collect_objects.py --db scratch.db --collection reveal-results            # dry run
    .venv/bin/python scripts/collect_objects.py --db scratch.db --collection reveal-results \\
        --release 2026.12.0 --class ScientificAccount --prefix MGI=http://www.informatics.jax.org/accession/MGI: --apply

The collection must be registered (`odore objects register`) with an open release
(POST /v1/collections/{key}/releases). Running it again changes nothing for objects already placed.

Database: a SQLite file (--db, required) unless CLAIMS_MYSQL_HOST is set. On MySQL, --apply also needs
--confirm-mysql, because that is a deployment's live database.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

BATCH = 500


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--collection", required=True, help="the object collection to place the objects in")
    parser.add_argument("--release", help="its open release (default: its only open release)")
    parser.add_argument("--db", help="SQLite database file (required unless CLAIMS_MYSQL_HOST is set)")
    parser.add_argument("--class", dest="classes", action="append", default=[], metavar="CLASS",
                        help="only objects of this DAPPER class (repeatable)")
    parser.add_argument("--deposit", action="append", default=[], metavar="ID",
                        help="only objects of this collection-less deposit (repeatable)")
    parser.add_argument("--prefix", action="append", default=[], metavar="PREFIX=EXPANSION",
                        help="declare this prefix on the collection before checking (repeatable)")
    parser.add_argument("--limit", type=int, help="at most this many objects")
    parser.add_argument("--apply", action="store_true", help="write; without it nothing is written")
    parser.add_argument("--confirm-mysql", action="store_true", help="allow --apply on MySQL")
    args = parser.parse_args(argv)

    mysql = bool(os.environ.get("CLAIMS_MYSQL_HOST"))
    if not mysql and not args.db:
        parser.error("--db names the SQLite database (the repository's claims.db is never assumed)")
    if mysql and args.apply and not args.confirm_mysql:
        parser.error("--apply on MySQL needs --confirm-mysql: that is a deployment's live database")
    path = None if mysql else str(Path(args.db).resolve())
    if path is not None and not Path(path).is_file():
        parser.error(f"{args.db} is not a database file")

    from service import db
    from service import prefixes as pfx
    from service.collections import identity as cidn
    from service.collections import objects as cobjects

    wanted = {}
    for item in args.prefix:
        prefix, sep, expansion = item.partition("=")
        if not sep:
            parser.error(f"--prefix {item!r}: write PREFIX=EXPANSION")
        wanted[prefix] = expansion
    try:
        wanted = pfx.parse_map(wanted, "--prefix")
    except pfx.PrefixError as exc:
        parser.error(str(exc))

    con = db.connect(path)
    try:
        print(f"database: {'mysql ' + (db.MYSQL_DATABASE or '?') if mysql else Path(path).name}; "
              f"mode: {'apply' if args.apply else 'dry run (nothing is written)'}")
        key = args.collection
        if con.execute("SELECT 1 FROM object_collections WHERE collection_key = ?", (key,)).fetchone() is None:
            print(f"refused: no object collection {key!r} is registered", file=sys.stderr)
            return 2
        open_rows = [r["version"] for r in con.execute(
            "SELECT version FROM object_releases WHERE collection_key = ? AND state = 'open' ORDER BY version", (key,))]
        version = args.release or (open_rows[0] if len(open_rows) == 1 else None)
        if version is None or version not in open_rows:
            print(f"refused: {key} has open releases {open_rows or 'none'}; name one open release with --release",
                  file=sys.stderr)
            return 2
        defn = json.loads(con.execute("SELECT definition FROM object_releases WHERE collection_key = ? AND version = ?",
                                      (key, version)).fetchone()["definition"])
        current = pfx.declared(con, key)
        problems = pfx.conflicts(key, current, wanted)
        if problems:
            print("refused: " + "; ".join(problems), file=sys.stderr)
            return 2
        allowed = {**current, **wanted}

        sql = (f"SELECT u.object_id AS object_id, MIN(dobj.deposit_id) AS deposit_id FROM ({pfx.UNCOLLECTED_SQL}) u "
               "JOIN deposit_objects dobj ON dobj.object_id = u.object_id JOIN deposits d ON d.deposit_id = "
               "dobj.deposit_id AND d.collection_key IS NULL")
        params: list = []
        if args.deposit:
            sql += f" WHERE dobj.deposit_id IN ({','.join('?' * len(args.deposit))})"
            params += args.deposit
        sql += " GROUP BY u.object_id ORDER BY u.object_id"
        found = [(r["object_id"], r["deposit_id"]) for r in con.execute(sql, params)]

        placed: list[dict] = []
        by_class: Counter = Counter()
        skipped: list[str] = []
        for n in range(0, len(found), BATCH):
            part = found[n:n + BATCH]
            rows = {r["id"]: r for r in con.execute(
                f"SELECT id, class_name, payload FROM dapper_objects WHERE id IN ({','.join('?' * len(part))})",
                [i for i, _ in part])}
            for oid, deposit_id in part:
                row = rows.get(oid)
                if row is None:
                    skipped.append(f"{oid}: recorded by deposit {deposit_id} but not stored")
                    continue
                cls = row["class_name"] or cidn.class_of(oid)
                if args.classes and cls not in args.classes:
                    continue
                doc = json.loads(row["payload"])
                bad = pfx.undeclared(cls, doc, allowed)
                if bad:
                    slot, value = bad[0]
                    skipped.append(f"{oid}: {slot} holds {value!r}, whose prefix {pfx.curie_prefix(value)} {key} "
                                   "does not declare" + (f" (and {len(bad) - 1} more)" if len(bad) > 1 else ""))
                    continue
                placed.append({"id": oid, "class_name": cls, "document": doc, "deposit_id": deposit_id})
                by_class[cls] += 1
                if args.limit is not None and len(placed) >= args.limit:
                    break
            if args.limit is not None and len(placed) >= args.limit:
                break

        verb = "placed" if args.apply else "would place"
        print(f"{len(found)} uncollected object(s) found; {verb} {len(placed)} in {key} {version}; "
              f"{len(skipped)} left out")
        for cls, count in sorted(by_class.items()):
            print(f"  {cls}: {count}")
        for line in skipped[:50]:
            print(f"  left out: {line}")
        if len(skipped) > 50:
            print(f"  ... and {len(skipped) - 50} more left out")
        if wanted:
            new = ", ".join(f"{p}={e}" for p, e in sorted(wanted.items()) if p not in current)
            print(f"  prefixes {'declared' if args.apply else 'to declare'}: {new or 'none new'}")
        if not args.apply:
            return 0
        def still_open():
            # Inside each write, as a locking read: a release closed meanwhile takes no more members (its members
            # File is already hashed), as a deposit's part is refused after the close.
            row = con.execute("SELECT state FROM object_releases WHERE collection_key = ? AND version = ?"
                              + con.dialect.lock_share, (key, version)).fetchone()
            if row is None or row["state"] != "open":
                raise SystemExit(f"stopped: {key} {version} is no longer open; objects placed so far stay placed")

        with con:
            still_open()
            pfx.declare(con, key, wanted, by="scripts/collect_objects.py", source="admin")
        for n in range(0, len(placed), BATCH):
            part = placed[n:n + BATCH]
            with con:
                still_open()
                for deposit_id in sorted({p["deposit_id"] for p in part}):
                    cobjects.add_objects(con, key, version, defn, deposit_id,
                                         [p for p in part if p["deposit_id"] == deposit_id])
        print("done")
        return 0
    finally:
        con.close()


if __name__ == "__main__":
    sys.exit(main())
