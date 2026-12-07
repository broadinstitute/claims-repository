"""Prefixes, identifier links and collection membership (docs/prefixes.md).

A CURIE such as `MGI:1201673` names its prefix (`MGI`); the prefix's expansion turns it into a web address.
OpenDORE keeps no repository-wide prefix table. Prefixes are declared per collection: by a deposit (a
DAPPER document's top-level `prefixes` map) or by a collection manifest's `prefixes`. Only DAPPER's own
prefixes (RESERVED) hold everywhere, with DAPPER's expansions.

Within one collection:
- a prefix keeps the expansion it was first declared with; declaring it again with another is refused;
- one expansion has one spelling: a second prefix for the same expansion is refused;
- a reserved prefix may not be given another expansion;
- every CURIE in a deposited object's identifier slots must use a declared or reserved prefix.

Ids are computed from CURIEs as written, so prefixes never enter a stored document and no CURIE is ever
rewritten. Links are computed when an object is served, from the prefixes of the collections holding it.

Which values are identifiers comes from the vendored DAPPER schema: slots whose range is a uriorcurie, uri
or curie type, and slots that reference another class. Inlined objects are walked with their own class's
slots. Prose slots are never read.
"""
from __future__ import annotations

import json
import re
from functools import lru_cache

from .collections import identity as cidn

RESERVED_NAMES = ("dapper", "dapper_class", "dapper_slot", "dapper_enum", "dapper_type")
PREFIX_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_.-]{0,63}\Z")
EXPANSION_RE = re.compile(r"[A-Za-z][A-Za-z0-9+.-]*:[^\s<>\"{}|\\^`]{1,500}\Z")
MAX_EXPANSION = 512
MAX_PREFIXES = 500
CURIE_RE = re.compile(r"([A-Za-z_][A-Za-z0-9_.-]*):(\S*)\Z")
# Schemes written without `//` that are absolute IRIs, not CURIEs (a URN has no web address, so it gets no link).
IRI_SCHEMES = frozenset({"http", "https", "urn", "mailto", "ftp", "file", "s3", "gs", "drs"})
_URI_TYPES = frozenset({"uriorcurie", "uri", "curie"})


class PrefixError(ValueError):
    """A prefix declaration or a CURIE a collection refuses (400)."""


@lru_cache(maxsize=1)
def reserved() -> dict[str, str]:
    """DAPPER's own prefixes and expansions, from the vendored schema."""
    declared = cidn.schema_view().schema.prefixes
    return {name: declared[name].prefix_reference for name in RESERVED_NAMES if name in declared}


# --- the shape of a prefix map -------------------------------------------------------------------------------

def parse_map(value, where: str = "prefixes") -> dict[str, str]:
    """A prefix map as sent ({PREFIX: expansion}), checked for shape and for two spellings of one expansion."""
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise PrefixError(f"{where} must be a map of prefix to expansion, e.g. {{\"MGI\": \"http://identifiers.org/mgi/MGI:\"}}")
    if len(value) > MAX_PREFIXES:
        raise PrefixError(f"{where} declares {len(value)} prefixes; at most {MAX_PREFIXES}")
    out: dict[str, str] = {}
    seen: dict[str, str] = {}
    for prefix, expansion in value.items():
        if not isinstance(prefix, str) or not PREFIX_RE.match(prefix):
            raise PrefixError(f"{where}: {str(prefix)[:80]!r} is not a prefix (a letter or _, then letters, digits, _ . -)")
        if (not isinstance(expansion, str) or len(expansion) > MAX_EXPANSION
                or not EXPANSION_RE.match(expansion)):
            raise PrefixError(f"{where}.{prefix} must be an absolute IRI of at most {MAX_EXPANSION} characters, "
                              f"not {str(expansion)[:120]!r}")
        if expansion in seen:
            raise PrefixError(f"{where}: {seen[expansion]} and {prefix} both expand to {expansion}; "
                              "one expansion has one spelling")
        seen[expansion] = prefix
        out[prefix] = expansion
    return out


def curie_prefix(value) -> str | None:
    """The prefix of a CURIE; None for anything else (an absolute IRI, a URN, a value without a colon)."""
    if not isinstance(value, str):
        return None
    match = CURIE_RE.match(value)
    if match is None or match.group(2).startswith("//") or match.group(1).lower() in IRI_SCHEMES:
        return None
    return match.group(1)


# --- identifier slots, from the schema ------------------------------------------------------------------------

@lru_cache(maxsize=None)
def identifier_slots(class_name: str) -> dict[str, tuple[str, frozenset]]:
    """slot -> ("id", ()) for a slot holding identifiers, or ("inlined", classes) for one holding inlined objects."""
    view = cidn.schema_view()
    if class_name not in view.all_classes():
        return {}
    out = {}
    for slot in view.class_induced_slots(class_name):
        ranges = [r for r in [slot.range, *[a.range for a in (slot.any_of or [])]] if r]
        uri = any(view.get_type(r) and _URI_TYPES & set(view.type_ancestors(r)) for r in ranges)
        classes = frozenset(r for r in ranges if view.get_class(r))
        if classes and (slot.inlined or slot.inlined_as_list):
            out[slot.name] = ("inlined", classes)
        elif uri or classes:
            out[slot.name] = ("id", frozenset())
    return out


def _inlined_class(value: dict, classes: frozenset) -> str | None:
    own = cidn.class_of(value.get("id") or "") if isinstance(value.get("id"), str) else None
    if own:
        return own
    for name in sorted(classes):
        if set(value) <= set(cidn.slots_of(name)):
            return name
    return sorted(classes)[0] if classes else None


def identifiers(class_name: str | None, document) -> list[tuple[str, str]]:
    """[(slot path, value)] for every string in an identifier slot of the document, inlined objects included."""
    out: list[tuple[str, str]] = []
    if not class_name or not isinstance(document, dict):
        return out
    spec = identifier_slots(class_name)
    for key, value in document.items():
        kind = spec.get(key)
        if kind is None:
            continue
        for item in value if isinstance(value, list) else [value]:
            if isinstance(item, str):
                out.append((key, item))
            elif isinstance(item, dict) and kind[0] == "inlined":
                inner = _inlined_class(item, kind[1])
                out += [(f"{key}.{path}", v) for path, v in identifiers(inner, item)]
    return out


def undeclared(class_name: str, document: dict, allowed) -> list[tuple[str, str]]:
    """[(slot, value)] of the CURIEs whose prefix is neither in `allowed` nor reserved."""
    known = set(allowed) | set(reserved())
    return [(slot, v) for slot, v in identifiers(class_name, document)
            if (p := curie_prefix(v)) is not None and p not in known]


# --- what a collection declares -------------------------------------------------------------------------------

def declared(con, key: str, lock: bool = False) -> dict[str, str]:
    """The collection's prefixes. `lock` reads them as a locking read (MySQL), which sees rows other transactions
    committed after this one's snapshot."""
    return {r["prefix"]: r["expansion"] for r in con.execute(
        "SELECT prefix, expansion FROM collection_prefixes WHERE collection_key = ? ORDER BY prefix"
        + (con.dialect.lock_share if lock else ""), (key,))}


def declared_many(con, keys) -> dict[str, dict[str, str]]:
    keys = sorted(set(keys))
    out: dict[str, dict[str, str]] = {k: {} for k in keys}
    if keys:
        for r in con.execute("SELECT collection_key, prefix, expansion FROM collection_prefixes WHERE collection_key "
                             f"IN ({','.join('?' * len(keys))})", keys):
            out[r["collection_key"]][r["prefix"]] = r["expansion"]
    return out


def conflicts(key: str, current: dict[str, str], wanted: dict[str, str]) -> list[str]:
    """Why `wanted` cannot be declared in a collection that declares `current` (empty: it can)."""
    problems = []
    fixed = reserved()
    by_expansion = {e: p for p, e in {**fixed, **current}.items()}
    for prefix, expansion in sorted(wanted.items()):
        if prefix in fixed and fixed[prefix] != expansion:
            problems.append(f"{prefix} is reserved for DAPPER and expands to {fixed[prefix]}, not {expansion}")
        elif prefix in current and current[prefix] != expansion:
            problems.append(f"{prefix} is already declared in {key} as {current[prefix]}; it cannot be redeclared "
                            f"as {expansion} (an operator corrects an expansion)")
        elif by_expansion.get(expansion, prefix) != prefix:
            problems.append(f"{prefix} and {by_expansion[expansion]} would both expand to {expansion} in {key}; "
                            "one expansion has one spelling")
    return problems


def declare(con, key: str, wanted: dict[str, str], *, by: str | None, source: str,
            deposit_id: str | None = None) -> list[str]:
    """Record prefixes on a collection, inside the caller's transaction. Returns the prefixes newly declared.
    Declaring a prefix again with the same expansion changes nothing; anything `conflicts` names is refused
    (PrefixError) and nothing is recorded. Reserved prefixes are never stored."""
    if not wanted:
        return []
    current = declared(con, key)
    problems = conflicts(key, current, wanted)
    if problems:
        raise PrefixError("; ".join(problems))
    fixed = reserved()
    new = {p: e for p, e in wanted.items() if p not in current and p not in fixed}
    if not new:
        return []
    inserted = []
    for p, e in sorted(new.items()):
        cur = con.execute(f"{con.dialect.insert_or_ignore} collection_prefixes (collection_key, prefix, expansion, "
                          f"declared_at, declared_by, deposit_id, source) VALUES (?, ?, ?, {con.dialect.now}, ?, ?, ?)",
                          (key, p, e, by, deposit_id, source))
        if cur.rowcount:
            inserted.append(p)
    # A concurrent deposit may have declared the same prefix, or the same expansion, first: the table's keys keep
    # one row. A locking re-read sees it even when it was committed after this transaction began, and says whether
    # the row is this declaration (the same expansion is fine, whoever wrote it).
    after = declared(con, key, lock=True)
    raced = {p: e for p, e in new.items() if after.get(p) != e}
    if raced:
        theirs = {p: e for p, e in after.items() if not (p in new and e == new[p])}
        raise PrefixError("; ".join(conflicts(key, theirs, raced)
                                    or [f"{p} could not be declared as {e} in {key}" for p, e in sorted(raced.items())]))
    if inserted:
        con.executemany("INSERT INTO collection_prefix_history (collection_key, prefix, expansion, previous_expansion, "
                        f"changed_at, changed_by, deposit_id, source, note) VALUES (?, ?, ?, NULL, {con.dialect.now}, "
                        "?, ?, ?, NULL)", [(key, p, new[p], by, deposit_id, source) for p in inserted])
    return inserted


def correct(con, key: str, prefix: str, expansion: str, *, by: str, note: str) -> str:
    """An operator's correction of a declared prefix's expansion, inside the caller's transaction. The prefix's
    spelling never changes (ids are computed from it); only where it points. Returns the previous expansion."""
    parse_map({prefix: expansion})
    current = declared(con, key)
    if prefix not in current:
        raise PrefixError(f"{key} declares no prefix {prefix}")
    if prefix in reserved():
        raise PrefixError(f"{prefix} is reserved for DAPPER")
    others = {p: e for p, e in current.items() if p != prefix}
    problems = conflicts(key, others, {prefix: expansion})
    if problems:
        raise PrefixError("; ".join(problems))
    con.execute(f"UPDATE collection_prefixes SET expansion = ?, declared_at = {con.dialect.now}, declared_by = ?, "
                "deposit_id = NULL, source = 'correction' WHERE collection_key = ? AND prefix = ?",
                (expansion, by, key, prefix))
    con.execute("INSERT INTO collection_prefix_history (collection_key, prefix, expansion, previous_expansion, "
                f"changed_at, changed_by, deposit_id, source, note) VALUES (?, ?, ?, ?, {con.dialect.now}, ?, NULL, "
                "'correction', ?)", (key, prefix, expansion, current[prefix], by, note))
    return current[prefix]


def history(con, key: str) -> list[dict]:
    return [{"prefix": r["prefix"], "expansion": r["expansion"], "previous_expansion": r["previous_expansion"],
             "changed_at": str(r["changed_at"]), "changed_by": r["changed_by"], "deposit_id": r["deposit_id"],
             "source": r["source"], "note": r["note"]}
            for r in con.execute("SELECT * FROM collection_prefix_history WHERE collection_key = ? ORDER BY id",
                                 (key,))]


def manifest_prefixes(con) -> list[tuple[str, dict]]:
    """(collection, prefixes) as each collection's published releases declare them in their manifests, oldest
    release first: what a database migrated before collection_prefixes existed has to backfill."""
    out = []
    # Sort the keys only, then read each manifest on its own: sorting rows that carry whole manifests runs MySQL out
    # of sort memory (error 1038 on the shared Aurora cluster).
    order = [r["release_id"] for r in con.execute(
        "SELECT release_id FROM collection_releases ORDER BY published_at, version")]
    for release_id in order:
        r = con.execute("SELECT collection_key, manifest FROM collection_releases WHERE release_id = ?",
                        (release_id,)).fetchone()
        record = r["manifest"] if isinstance(r["manifest"], dict) else json.loads(r["manifest"])
        found = (record.get("manifest") or {}).get("prefixes") if isinstance(record, dict) else None
        if found:
            out.append((r["collection_key"], found))
    return out


def backfill_from_manifests(con, apply: bool) -> list[str]:
    """Declare every published manifest's prefixes on its collection. Never refuses: a prefix that conflicts is
    reported and skipped. Returns one line per prefix declared (or, without `apply`, that would be)."""
    lines = []
    pending: dict[str, dict[str, str]] = {}
    for key, found in manifest_prefixes(con):
        try:
            wanted = parse_map(found, f"{key} manifest prefixes")
        except PrefixError as exc:
            lines.append(f"skip {key}: {exc}")
            continue
        current = {**declared(con, key), **pending.get(key, {})}
        for prefix, expansion in sorted(wanted.items()):
            problems = conflicts(key, current, {prefix: expansion})
            if problems:
                lines.append(f"skip {key} {prefix}: {problems[0]}")
            elif prefix not in current and prefix not in reserved():
                current[prefix] = expansion
                pending.setdefault(key, {})[prefix] = expansion
                lines.append(f"{'declare' if apply else 'would declare'} {key} {prefix} = {expansion}")
    if apply:
        with con:
            for key, new in pending.items():
                declare(con, key, new, by="backfill", source="manifest")
    return lines


# --- membership: which collections hold an object -------------------------------------------------------------

# (object_id, collection_key, version) for every way an object belongs to a collection: a member of an object
# release; a claim (or its proposition) a file-based release minted; a Dataset of a release; the release's own
# ResultCollection. `{w}` is a filter on the object id column of each branch.
_MEMBERSHIP = (
    "SELECT ro.object_id AS object_id, ro.collection_key AS collection_key, ro.version AS version "
    "FROM release_objects ro WHERE {w_ro} "
    "UNION SELECT rc.claim_id, r.collection_key, r.version FROM result_claims rc "
    "JOIN release_mint_contexts rm ON rm.activity_id = rc.activity_id "
    "JOIN collection_releases r ON r.release_id = rm.release_id WHERE {w_claim} "
    "UNION SELECT rc.proposition_id, r.collection_key, r.version FROM result_claims rc "
    "JOIN release_mint_contexts rm ON rm.activity_id = rc.activity_id "
    "JOIN collection_releases r ON r.release_id = rm.release_id WHERE {w_prop} "
    "UNION SELECT rd.dataset_id, r.collection_key, r.version FROM release_datasets rd "
    "JOIN collection_releases r ON r.release_id = rd.release_id WHERE {w_ds} "
    "UNION SELECT r.release_id, r.collection_key, r.version FROM collection_releases r WHERE {w_rel}"
)
_COLUMNS = {"w_ro": "ro.object_id", "w_claim": "rc.claim_id", "w_prop": "rc.proposition_id",
            "w_ds": "rd.dataset_id", "w_rel": "r.release_id"}


def membership_sql(where: str | None = None) -> str:
    """The membership union; `where` (with `{col}` for the object id column) filters every branch."""
    return _MEMBERSHIP.format(**{k: (where.format(col=c) if where else "1 = 1") for k, c in _COLUMNS.items()})


def titles(con, keys) -> dict[str, str]:
    keys = sorted(set(keys))
    if not keys:
        return {}
    return {r["collection_key"]: r["title"] for r in con.execute(
        f"SELECT collection_key, title FROM collections WHERE collection_key IN ({','.join('?' * len(keys))})", keys)}


def memberships(con, object_ids) -> dict[str, list[dict]]:
    """object id -> [{key, title (when known), version}], one entry per collection release holding it."""
    ids = list(dict.fromkeys(i for i in object_ids if isinstance(i, str)))
    found: dict[str, set] = {i: set() for i in ids}
    for n in range(0, len(ids), 200):
        part = ids[n:n + 200]
        marks = ",".join("?" * len(part))
        sql = membership_sql("{col} IN (" + marks + ")")
        for r in con.execute(sql, part * len(_COLUMNS)):
            found[r["object_id"]].add((r["collection_key"], r["version"]))
    named = titles(con, {k for pairs in found.values() for k, _ in pairs})
    return {i: [{"key": k, **({"title": named[k]} if named.get(k) else {}), "version": v}
                for k, v in sorted(pairs)] for i, pairs in found.items()}


# --- links ----------------------------------------------------------------------------------------------------

def links(class_name: str | None, document: dict, holders: list[str], prefix_maps: dict[str, dict[str, str]],
          resolver) -> tuple[dict, dict, list[dict]]:
    """(links, links_by_collection, disagreements) for one object.

    links: {CURIE: URL} for every identifier whose prefix is reserved or declared, alike, by the collections
    holding the object (`dapper:` ids link to this service's resolver). links_by_collection: {collection:
    {CURIE: URL}} for CURIEs whose prefix the holding collections declare differently; those are left out of
    links. disagreements: [{prefix, expansions: {collection: expansion}, curies}]."""
    fixed = reserved()
    plain: dict[str, str] = {}
    split: dict[str, dict[str, str]] = {}
    disagree: dict[str, dict] = {}
    for _slot, value in identifiers(class_name, document):
        prefix = curie_prefix(value)
        if prefix is None or value in plain:
            continue
        local = value[len(prefix) + 1:]
        if prefix == "dapper":
            plain[value] = resolver(value)
            continue
        if prefix in fixed:
            plain[value] = fixed[prefix] + local
            continue
        expansions = {k: prefix_maps.get(k, {})[prefix] for k in holders if prefix in prefix_maps.get(k, {})}
        if not expansions:
            continue
        if len(set(expansions.values())) == 1:
            plain[value] = next(iter(expansions.values())) + local
            continue
        for k, e in expansions.items():
            split.setdefault(k, {})[value] = e + local
        entry = disagree.setdefault(prefix, {"prefix": prefix, "expansions": expansions, "curies": []})
        entry["curies"].append(value)
    return plain, split, [disagree[p] for p in sorted(disagree)]


def presentation(con, object_id: str, document: dict, resolver) -> dict:
    """The presentation-only members GET /v1/objects/{id} adds to a document: `collections`, `links` and, when
    the holding collections disagree on a prefix, `links_by_collection`. Computed per request; never stored or
    hashed. For the classes whose stored document has a `links` slot of its own (CausalGraph, MechanisticModel,
    StructuralCausalModel), or any stored document holding a `links` key, the map is served as `identifier_links`
    so it never replaces stored content."""
    cls = cidn.class_of(object_id) or (document.get("class_name") if isinstance(document, dict) else None)
    held = memberships(con, [object_id])[object_id]
    keys = sorted({m["key"] for m in held})
    plain, split, _ = links(cls, document, keys, declared_many(con, keys), resolver)
    stored_links = "links" in identifier_slots(cls or "") or (isinstance(document, dict) and "links" in document)
    name = "identifier_links" if stored_links else "links"
    out = {"collections": held, name: plain}
    if split:
        out["links_by_collection"] = split
    return out


def several_collections_sql() -> str:
    """Object ids held by more than one collection (versions of one collection count once)."""
    return (f"SELECT object_id FROM ({membership_sql()}) m GROUP BY object_id "
            "HAVING COUNT(DISTINCT collection_key) > 1")


# Objects deposited with no collection (before every deposit had to name one) and in no object release since.
UNCOLLECTED_SQL = (
    "SELECT DISTINCT dobj.object_id AS object_id FROM deposit_objects dobj "
    "JOIN deposits d ON d.deposit_id = dobj.deposit_id WHERE d.collection_key IS NULL "
    "AND NOT EXISTS (SELECT 1 FROM release_objects ro WHERE ro.object_id = dobj.object_id)"
)


def prefix_conflicts(con) -> dict[str, dict[str, str]]:
    """prefix -> {collection: expansion}, for every prefix collections declare with different expansions."""
    by_prefix: dict[str, dict[str, str]] = {}
    for r in con.execute("SELECT collection_key, prefix, expansion FROM collection_prefixes ORDER BY prefix, collection_key"):
        by_prefix.setdefault(r["prefix"], {})[r["collection_key"]] = r["expansion"]
    return {p: m for p, m in by_prefix.items() if len(set(m.values())) > 1}


def disagreements(con, resolver, limit: int = 5000) -> dict:
    """Objects whose holding collections declare a prefix they use differently. Reported, never refused.
    Only objects held by two collections that disagree on some prefix are read, at most `limit` of them."""
    conflicting = prefix_conflicts(con)
    keys = sorted({k for m in conflicting.values() for k in m})
    out = {"conflicts": [{"prefix": p, "expansions": m} for p, m in sorted(conflicting.items())],
           "objects": [], "scanned": 0, "truncated": False}
    if len(keys) < 2:
        return out
    marks = ",".join("?" * len(keys))
    held: dict[str, set] = {}
    for r in con.execute(f"SELECT object_id, collection_key FROM ({membership_sql()}) m WHERE collection_key IN "
                         f"({marks}) GROUP BY object_id, collection_key ORDER BY object_id", keys):
        held.setdefault(r["object_id"], set()).add(r["collection_key"])
    candidates = [i for i, ks in held.items() if len(ks) > 1]
    out["truncated"] = len(candidates) > limit
    candidates = candidates[:limit]
    maps = declared_many(con, keys)
    for n in range(0, len(candidates), 500):
        part = candidates[n:n + 500]
        rows = con.execute(f"SELECT id, payload FROM dapper_objects WHERE id IN ({','.join('?' * len(part))})",
                           part).fetchall()
        for r in rows:
            doc = json.loads(r["payload"]) if isinstance(r["payload"], str) else r["payload"]
            cls = cidn.class_of(r["id"]) or (doc.get("class_name") if isinstance(doc, dict) else None)
            _plain, _split, found = links(cls, doc, sorted(held[r["id"]]), maps, resolver)
            if found:
                out["objects"].append({"id": r["id"], "className": cls, "disagreements": found})
    out["scanned"] = len(candidates)
    out["objects"].sort(key=lambda o: o["id"])
    return out
