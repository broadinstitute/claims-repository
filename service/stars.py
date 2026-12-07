"""Stars and trending: which collections people mark, and which are being queried (docs/collections.md).

A signed-in user stars a collection through the account API (service/account.py):

    POST /v1/account/collections/{key}/star     idempotent: {collection, starred: true, stars}
    POST /v1/account/collections/{key}/unstar   idempotent: {collection, starred: false, stars}
    GET  /v1/account/stars                      the user's starred collections, newest star first

Public routes show only counts, never who starred: every entry of GET /v1/collections and GET /v1/collections/{key}
carries `stars` and `query_runs_7d`, and GET /v1/collections/trending ranks collections over a window of days.

collection_activity_daily keeps one row per collection and UTC day: `query_runs` counts successful runQuery calls
(GraphQL `runQuery` and REST `POST /v1/collections/{c}/queries/{name}:run`), `new_stars` counts stars given that day
(kept as a record). Trending's `new_stars` is read from collection_stars instead: the stars that still stand and
were given in the window, so it never exceeds a collection's stars. A window of N days is today (UTC) and the N - 1 days before it. A collection's
trending score over a window is `query_runs + STAR_WEIGHT * new_stars`.

Counting a query run is best effort: it runs after the query's own writes have committed, in its own short
transaction, and any failure is logged and dropped, so it can never fail or hold up a query.
"""
from __future__ import annotations

import sys
from collections import Counter
from datetime import datetime, timedelta, timezone

from . import orgs

STAR_WEIGHT = 5
DEFAULT_WINDOW = 7
MAX_WINDOW = 90
SORTS = ("trending", "stars", "recent", "name")


class UnknownCollection(orgs.NotFound):
    pass


# --- days ---------------------------------------------------------------------------------------------------

def today() -> str:
    """Today's UTC date, YYYY-MM-DD."""
    return datetime.now(timezone.utc).date().isoformat()


def window_start(days: int, now: str | None = None) -> str:
    """The first day of a window of `days` days ending today (UTC): today counts as one of them."""
    end = datetime.strptime(now or today(), "%Y-%m-%d").date()
    return (end - timedelta(days=max(1, int(days)) - 1)).isoformat()


# --- counts -------------------------------------------------------------------------------------------------

def _int(value) -> int:
    """A count as an int (MySQL's SUM() is a Decimal)."""
    return int(value or 0)


def star_counts(con, keys=None) -> dict[str, int]:
    """{collection: number of stars}, for `keys` (or every starred collection)."""
    if keys is None:
        rows = con.execute("SELECT collection_key, COUNT(*) AS n FROM collection_stars GROUP BY collection_key")
        return {r["collection_key"]: _int(r["n"]) for r in rows}
    keys = sorted(set(keys))
    out: dict[str, int] = {}
    for i in range(0, len(keys), 200):
        part = keys[i:i + 200]
        for r in con.execute(f"SELECT collection_key, COUNT(*) AS n FROM collection_stars WHERE collection_key IN "
                             f"({','.join('?' * len(part))}) GROUP BY collection_key", part):
            out[r["collection_key"]] = _int(r["n"])
    return out


def star_count(con, key: str) -> int:
    return _int(con.execute("SELECT COUNT(*) AS n FROM collection_stars WHERE collection_key = ?",
                            (key,)).fetchone()["n"])


def window_activity(con, days: int = DEFAULT_WINDOW, key: str | None = None) -> dict[str, dict]:
    """{collection: {query_runs, new_stars}} over the window of `days` days ending today (UTC). Query runs are
    summed from the daily counters; new stars are the stars that still stand and were given in the window, so they
    never exceed a collection's stars (starring, unstarring and starring again counts once)."""
    start = window_start(days)
    runs_sql = "SELECT collection_key, SUM(query_runs) AS n FROM collection_activity_daily WHERE day >= ?"
    stars_sql = "SELECT collection_key, COUNT(*) AS n FROM collection_stars WHERE starred_at >= ?"
    params: list = [start]
    if key is not None:
        runs_sql += " AND collection_key = ?"
        stars_sql += " AND collection_key = ?"
        params.append(key)
    out: dict[str, dict] = {}
    for r in con.execute(runs_sql + " GROUP BY collection_key", params):
        out.setdefault(r["collection_key"], {"query_runs": 0, "new_stars": 0})["query_runs"] = _int(r["n"])
    for r in con.execute(stars_sql + " GROUP BY collection_key", params):
        out.setdefault(r["collection_key"], {"query_runs": 0, "new_stars": 0})["new_stars"] = _int(r["n"])
    return out


def score(activity: dict | None) -> int:
    activity = activity or {}
    return _int(activity.get("query_runs")) + STAR_WEIGHT * _int(activity.get("new_stars"))


def _bump(con, key: str, runs: int = 0, stars: int = 0) -> None:
    """Add to today's counters of a collection, inside the caller's transaction."""
    con.execute(con.dialect.bump_activity, (key, today(), runs, stars, runs, stars))


# --- stars --------------------------------------------------------------------------------------------------

def _known(con, key) -> str:
    if not isinstance(key, str) or not orgs.KEY_RE.match(key) or not orgs.collection_org(con, key)[0]:
        raise UnknownCollection(f"no collection {str(key)[:80]!r}")
    return key


def star(con, key, email: str) -> dict:
    """Star a collection for `email`. Starring it again changes nothing. No commit."""
    key = _known(con, key)
    added = con.execute(f"{con.dialect.insert_or_ignore} collection_stars (collection_key, email, starred_at) "
                        "VALUES (?, ?, ?)", (key, email, orgs._now())).rowcount
    if added == 1:
        _bump(con, key, stars=1)
    return {"collection": key, "starred": True, "stars": star_count(con, key)}


def unstar(con, key, email: str) -> dict:
    """Take back a star. Unstarring a collection one has not starred changes nothing. No commit."""
    key = _known(con, key)
    con.execute("DELETE FROM collection_stars WHERE collection_key = ? AND email = ?", (key, email))
    return {"collection": key, "starred": False, "stars": star_count(con, key)}


def my_stars(con, email: str) -> list[dict]:
    """[{key, title, kind, organization, stars, starred_at}] of the collections `email` starred, newest first."""
    rows = con.execute("SELECT collection_key, starred_at FROM collection_stars WHERE email = ? "
                       "ORDER BY starred_at DESC, collection_key", (email,)).fetchall()
    keys = [r["collection_key"] for r in rows]
    counts = star_counts(con, keys)
    out = []
    for r in rows:
        entry = orgs.collection_entry(con, r["collection_key"])
        if entry is None:
            continue
        out.append({"key": entry["key"], "title": entry["title"], "kind": entry["kind"],
                    "organization": entry["organization"], "stars": counts.get(entry["key"], 0),
                    "starred_at": orgs.iso(r["starred_at"])})
    return out


# --- query runs ---------------------------------------------------------------------------------------------

def note_query_run(con, collection: str) -> None:
    """Remember on the request's connection that a runQuery for `collection` succeeded; record_query_runs writes
    them once the whole request has."""
    runs = getattr(con, "query_runs", None)
    if runs is None:
        runs = con.query_runs = []
    runs.append(collection)


def record_query_runs(con, collections=None) -> None:
    """Count successful query runs (default: those noted on `con`) in today's activity, in their own short
    transaction. Best effort: never raises, so counting can never fail a query."""
    if collections is None:
        collections = getattr(con, "query_runs", None) or []
    counts = Counter(c for c in collections if isinstance(c, str) and orgs.KEY_RE.match(c))
    if not counts:
        return
    try:
        if not con.dialect.sqlite:
            # Wait at most a moment for a counter row another request holds; a lost count is acceptable.
            con.execute("SET SESSION innodb_lock_wait_timeout = 2")
        with con:
            for key, n in sorted(counts.items()):
                _bump(con, key, runs=n)
    except Exception as exc:  # noqa: BLE001 - counting must never fail the query it counts
        try:
            con.rollback()
        except Exception:  # noqa: BLE001
            pass
        print(f"query-run count dropped for {sorted(counts)}: {exc!r}", file=sys.stderr, flush=True)


# --- public views -------------------------------------------------------------------------------------------

def with_counts(con, entries: list[dict], key_field: str = "id") -> list[dict]:
    """Add `stars` and `query_runs_7d` to collection entries (public: counts only)."""
    counts = star_counts(con)
    runs = window_activity(con, DEFAULT_WINDOW)
    for e in entries:
        e["stars"] = counts.get(e[key_field], 0)
        e["query_runs_7d"] = runs.get(e[key_field], {}).get("query_runs", 0)
    return entries


def counts_of(con, key: str) -> dict:
    """{stars, query_runs_7d} of one collection."""
    return {"stars": star_count(con, key),
            "query_runs_7d": window_activity(con, DEFAULT_WINDOW, key).get(key, {}).get("query_runs", 0)}


def _recent(con) -> dict[str, str]:
    """{collection: its latest release published, or object release opened or closed} as ISO text."""
    latest: dict[str, list] = {}
    for r in con.execute("SELECT collection_key, MAX(published_at) AS t FROM collection_releases "
                         "GROUP BY collection_key"):
        latest.setdefault(r["collection_key"], []).append(r["t"])
    for r in con.execute("SELECT collection_key, MAX(opened_at) AS o, MAX(closed_at) AS c FROM object_releases "
                         "GROUP BY collection_key"):
        latest.setdefault(r["collection_key"], []).extend([r["o"], r["c"]])
    return {k: orgs._latest(*v) for k, v in latest.items()}


def sort_entries(con, entries: list[dict], sort: str | None) -> list[dict]:
    """Order GET /v1/collections entries (which carry `stars` already).

    trending  score over the last DEFAULT_WINDOW days, then stars, then key (score 0 last)
    stars     most stars first, then key
    recent    latest release published (or object release opened or closed) first, then key
    name      title, case ignored, then key
    None      unchanged (by key)"""
    if sort is None:
        return entries
    if sort not in SORTS:
        raise ValueError(f"sort is one of {', '.join(SORTS)}")
    if sort == "trending":
        activity = window_activity(con, DEFAULT_WINDOW)
        return sorted(entries, key=lambda e: (-score(activity.get(e["id"])), -e["stars"], e["id"]))
    if sort == "stars":
        return sorted(entries, key=lambda e: (-e["stars"], e["id"]))
    if sort == "name":
        return sorted(entries, key=lambda e: ((e.get("title") or e["id"]).casefold(), e["id"]))
    when = _recent(con)
    dated = sorted((e for e in entries if when.get(e["id"])), key=lambda e: e["id"])
    dated.sort(key=lambda e: when[e["id"]], reverse=True)
    return dated + sorted((e for e in entries if not when.get(e["id"])), key=lambda e: e["id"])


def trending(con, listed: list[dict], days: int = DEFAULT_WINDOW, limit: int = 6) -> dict:
    """{window_days, collections: [{key, title, kind, organization, stars, query_runs, new_stars, score}]}: the
    publicly listed collections (`listed`, GET /v1/collections entries) with a score above 0 over the window,
    highest score first, then most stars, then key."""
    activity = window_activity(con, days)
    counts = star_counts(con)
    out = []
    for c in listed:
        a = activity.get(c["id"])
        s = score(a)
        if s <= 0:
            continue
        out.append({"key": c["id"], "title": c["title"], "kind": c["kind"], "organization": c["organization"],
                    "stars": counts.get(c["id"], 0), "query_runs": a["query_runs"], "new_stars": a["new_stars"],
                    "score": s})
    out.sort(key=lambda e: (-e["score"], -e["stars"], e["key"]))
    return {"window_days": days, "collections": out[:limit]}
