#!/usr/bin/env python3
"""Assign a collection to an organization, for an operator (docs/organizations.md).

A collection published before organizations existed belongs to none (a legacy collection): only the API's admins
may publish to it. Assigning it lets the organization's members publish, deposit, open and close releases, and
push its docs.

  scripts/assign_collection.py pigean kpn                       # dry run: what would change
  scripts/assign_collection.py pigean kpn --apply               # change it
  scripts/assign_collection.py pigean kpn --db /path/claims.db --apply

The organization must exist (create a team organization on the site: Account, Organizations, New). A collection
already in another organization is moved only with --move.

Runs against the SQLite file --db names (default CLAIMS_DB, else ./claims.db), or MySQL when CLAIMS_MYSQL_HOST is
set. QA and prod share one MySQL database, so a change there applies to both: --confirm-mysql is required to touch
it at all, even for a dry run.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from service import db, orgs  # noqa: E402


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("collection", help="the collection key, e.g. pigean")
    parser.add_argument("organization", help="the organization key, e.g. kpn")
    parser.add_argument("--db", help="a SQLite database file (ignored when CLAIMS_MYSQL_HOST is set)")
    parser.add_argument("--confirm-mysql", action="store_true",
                        help="required when CLAIMS_MYSQL_HOST is set: QA and prod share that database")
    parser.add_argument("--move", action="store_true", help="move a collection that is in another organization")
    parser.add_argument("--apply", action="store_true", help="make the change (default: a dry run)")
    args = parser.parse_args(argv)

    if db.MYSQL_HOST and not args.confirm_mysql:
        print(f"Refusing: CLAIMS_MYSQL_HOST is set (MySQL {db.MYSQL_HOST}/{db.MYSQL_DATABASE}, shared by QA and "
              "prod). Add --confirm-mysql if you mean it.", file=sys.stderr)
        return 2
    where = f"MySQL {db.MYSQL_HOST}/{db.MYSQL_DATABASE}" if db.MYSQL_HOST else f"SQLite {args.db or db.DB_PATH}"
    print(f"Database: {where}", file=sys.stderr)
    con = db.connect(args.db)
    try:
        org = orgs.organization(con, args.organization)
        if org is None:
            print(f"No organization {args.organization!r}. Create it on the site first.", file=sys.stderr)
            return 1
        exists, current = orgs.collection_org(con, args.collection)
        if not exists:
            print(f"No collection {args.collection!r}.", file=sys.stderr)
            return 1
        if current == args.organization:
            print(f"{args.collection} is already in {args.organization} ({org['name']}). Nothing to do.")
            return 0
        if current and not args.move:
            print(f"{args.collection} is in {current}; pass --move to move it to {args.organization}.", file=sys.stderr)
            return 1
        change = f"{args.collection}: {current or 'no organization (legacy)'} -> {args.organization} ({org['name']})"
        if not args.apply:
            print(f"dry run  {change}\nRun again with --apply to make the change.")
            return 0
        with con:
            orgs.assign(con, args.collection, args.organization)
            orgs._audit(con, "collection_assigned", None, change)
        print(f"assigned {change}")
        return 0
    except orgs.OrgError as exc:
        print(exc.detail, file=sys.stderr)
        return 1
    finally:
        con.close()


if __name__ == "__main__":
    sys.exit(main())
