#!/usr/bin/env python3
"""Vendor dapper's identity module and schema at a pinned commit.

The service mints DAPPER-ID-1 ids with dapper's own `dapper_identity.py`
against dapper's own schema, so its ids are the ids dapper's tooling computes.
Copies, from a local dapper checkout at a git ref, into vendor/dapper/ with
the same relative layout (identity/dapper_identity.py finds schema/dapper.yaml
one directory up), and records the ref and commit in vendor/dapper/VENDOR.json.
Every schema module at the ref is copied (0.3 splits the schema into modules
that dapper.yaml imports), and the vendor directory is cleared first so no file
from an older layout survives. The version being replaced is first copied to
vendor/dapper-archive/<its version>/, so ids minted under it can still be
recomputed (docs/dapper-version-migration.md). Last, it checks that DAPPER's
converter steps lead from every archived version to the new one, and fails if
one is missing: stored objects minted under that version could not be migrated.

    .venv/bin/python scripts/vendor_dapper.py --dapper ~/src/research/dapper --ref 0.3.1
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEST = ROOT / "vendor" / "dapper"
ARCHIVE = ROOT / "vendor" / "dapper-archive"


def version_of(text: str) -> str:
    return re.search(r"(?m)^version:\s*(\S+)", text).group(1)


def archive_current(incoming: str) -> str | None:
    """Copy the vendored version being replaced to vendor/dapper-archive/<version>/. Re-vendoring the
    same version (a later commit of it) replaces it without archiving."""
    schema = DEST / "schema" / "dapper.yaml"
    if not schema.exists():
        return None
    version = version_of(schema.read_text())
    if version == incoming:
        return None
    target = ARCHIVE / version
    if not target.exists():
        shutil.copytree(DEST, target, ignore=shutil.ignore_patterns("__pycache__"))
    return version
# The identity module, DAPPER's release-to-release converter (which the service runs to migrate stored
# documents; it imports tools/scientific_claims.py), and the license.
FILES = ["identity/dapper_identity.py", "identity/test_vectors.json", "converter/migrate.py",
         "tools/scientific_claims.py", "LICENSE"]


def git(dapper: Path, *args: str) -> bytes:
    return subprocess.run(["git", "-C", str(dapper), *args], check=True, capture_output=True).stdout


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dapper", type=Path, required=True, help="local broadinstitute/dapper checkout")
    parser.add_argument("--ref", required=True, help="tag, branch or commit to vendor")
    args = parser.parse_args()
    commit = git(args.dapper, "rev-parse", f"{args.ref}^{{commit}}").decode().strip()
    modules = [p for p in git(args.dapper, "ls-tree", "--name-only", commit, "schema/").decode().split()
               if p.endswith(".yaml")]
    if "schema/dapper.yaml" not in modules:
        raise SystemExit(f"{args.ref} has no schema/dapper.yaml")
    archived = archive_current(version_of(git(args.dapper, "show", f"{commit}:schema/dapper.yaml").decode()))
    if archived:
        print(f"kept {archived} in {(ARCHIVE / archived).relative_to(ROOT)}")
    if DEST.exists():
        shutil.rmtree(DEST)
    files = {}
    for rel in sorted(modules) + FILES:
        data = git(args.dapper, "show", f"{commit}:{rel}")
        out = DEST / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(data)
        files[rel] = hashlib.sha256(data).hexdigest()
    (DEST / "VENDOR.json").write_text(json.dumps(
        {"repository": "broadinstitute/dapper", "ref": args.ref, "commit": commit, "files": files},
        indent=2) + "\n")
    print(f"vendored dapper {args.ref} ({commit[:10]}) into {DEST.relative_to(ROOT)}")
    check_migration_chain()


def check_migration_chain() -> None:
    """Every archived version must reach the vendored one through DAPPER's converter steps, or stored objects minted
    under it could never be migrated (docs/dapper-version-migration.md). Checked in a fresh interpreter, so the
    files just written are the ones loaded."""
    import sys

    code = ("import json, sys; sys.path.insert(0, sys.argv[1]); from service import dapper_migration as d; "
            "print(json.dumps(d.version_info()))")
    out = subprocess.run([sys.executable, "-c", code, str(ROOT)], capture_output=True, text=True)
    if out.returncode != 0:
        raise SystemExit(f"could not load the vendored converter:\n{out.stderr[-2000:]}")
    info = json.loads(out.stdout.strip().splitlines()[-1])
    for version, steps in sorted(info["chains"].items()):
        print(f"  migrates from {version}: {' -> '.join([version, *steps])}")
    if info["problems"]:
        raise SystemExit("the vendored DAPPER cannot migrate everything stored before it:\n  "
                         + "\n  ".join(info["problems"])
                         + "\nAsk for the missing converter step in DAPPER before merging this vendoring.")


if __name__ == "__main__":
    main()
