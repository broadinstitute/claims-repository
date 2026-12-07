"""Stars and trending (service/stars.py): starring through the account API, counts on public routes (never who
starred), query runs counted for GraphQL runQuery and the REST :run route, the trending window and order, the
sort options of GET /v1/collections, and migration 015 against the SQLite schema."""
from __future__ import annotations

import re
import shutil
import sys
import tempfile
import time
import uuid
from datetime import date, timedelta
from pathlib import Path

import jwt
import pytest
from fastapi.testclient import TestClient

from service import admin_gateway, stars
from service import db as service_db
from service.app import app
from service.collections.manifest import load_collection, load_release
from service.collections.publish import publish

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures" / "collections"
RELEASE = FIX / "pigean-fixture-release.yaml"
QUERY = "top-genes-with-sets"
VARIABLES = {"trait": "FIXPHENO", "library": "fixture-v1", "priorMax": 10.0, "topGenes": 1, "setsPerGene": 0}
SECRET = "stars-test-secret-at-least-32-characters"
STARRER = "Star.Gazer@Example.org"
web = TestClient(app)


@pytest.fixture(scope="module", autouse=True)
def collections():
    """Three published collections, alpha-pigean, pigean and zeta-pigean (copies of the PIGEAN fixture), in this
    module's own database."""
    saved = service_db.DB_PATH
    service_db.DB_PATH = str(Path(tempfile.mkdtemp()) / "stars.db")
    work = Path(tempfile.mkdtemp())
    spec, base = load_release(RELEASE)
    titles = {"pigean": "PIGEAN gene and gene-set associations", "alpha-pigean": "Zebra results",
              "zeta-pigean": "aardvark results"}
    try:
        for key, title in titles.items():
            root = FIX / "pigean"
            if key != "pigean":
                root = work / key
                shutil.copytree(FIX / "pigean", root)
                text = (root / "collection.yaml").read_text()
                text = re.sub(r"(?m)^collection: pigean$", f"collection: {key}", text)
                text = re.sub(r"(?m)^title: .*$", f"title: {title}", text)
                (root / "collection.yaml").write_text(text)
            con = service_db.connect()
            try:
                publish(con, load_collection(root), spec, base)
            finally:
                con.close()
        yield sorted(titles)
    finally:
        shutil.rmtree(work, ignore_errors=True)
        service_db.DB_PATH = saved


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    monkeypatch.setattr(admin_gateway, "SECRET", SECRET)
    con = service_db.connect()
    with con:
        con.execute("DELETE FROM collection_stars")
        con.execute("DELETE FROM collection_activity_daily")
    con.close()


def _assertion(purpose: str, sub: str) -> dict:
    now = int(time.time())
    claims = {"iss": admin_gateway.ISSUER, "aud": admin_gateway.AUDIENCE, "iat": now, "exp": now + 120,
              "jti": str(uuid.uuid4()), "sub": sub, "purpose": purpose, "email_verified": True}
    return {"Authorization": "Bearer " + jwt.encode(claims, SECRET, algorithm="HS256")}


def _star(key, who=STARRER, action="star"):
    return web.post(f"/v1/account/collections/{key}/{action}", headers=_assertion("user_write", who))


def _activity(key=None) -> list[dict]:
    con = service_db.connect()
    try:
        sql = "SELECT collection_key, day, query_runs, new_stars FROM collection_activity_daily"
        rows = con.execute(sql + (" WHERE collection_key = ?" if key else "") + " ORDER BY collection_key, day",
                           (key,) if key else ()).fetchall()
        return [dict(r) for r in rows]
    finally:
        con.close()


def _put_activity(key: str, days_ago: int, runs: int = 0, new_stars: int = 0) -> None:
    day = (date.fromisoformat(stars.today()) - timedelta(days=days_ago)).isoformat()
    con = service_db.connect()
    with con:
        con.execute(con.dialect.bump_activity, (key, day, runs, new_stars, runs, new_stars))
    con.close()


def _listed(**params) -> dict:
    r = web.get("/v1/collections", params=params)
    assert r.status_code == 200, r.text
    return {c["id"]: c for c in r.json()["collections"]}


def _run_rest(key="pigean", variables=None):
    return web.post(f"/v1/collections/{key}/queries/{QUERY}:run", json={"variables": variables or VARIABLES,
                                                                         "claims": []})


def _run_graphql(query: str, variables=None):
    return web.post("/v1/graphql", json={"query": query, "variables": {"v": variables or VARIABLES}})


TWO_RUNS = ('query($v: JSON) { a: runQuery(collection: "pigean", query: "%s", variables: $v, claims: []) '
            'b: runQuery(collection: "zeta-pigean", query: "%s", variables: $v, claims: []) }' % (QUERY, QUERY))


# --- stars --------------------------------------------------------------------------------------------------

def test_star_and_unstar_are_idempotent_and_count_new_stars_once():
    first = _star("pigean")
    assert first.status_code == 200, first.text
    assert first.json() == {"collection": "pigean", "starred": True, "stars": 1}
    assert first.headers["cache-control"] == "no-store"
    assert _star("pigean").json() == {"collection": "pigean", "starred": True, "stars": 1}  # the same email again
    assert _star("pigean", "other@example.org").json()["stars"] == 2
    assert _activity("pigean") == [{"collection_key": "pigean", "day": stars.today(), "query_runs": 0,
                                    "new_stars": 2}]

    gone = _star("pigean", action="unstar")
    assert gone.status_code == 200 and gone.json() == {"collection": "pigean", "starred": False, "stars": 1}
    assert _star("pigean", action="unstar").json() == {"collection": "pigean", "starred": False, "stars": 1}
    assert _activity("pigean")[0]["new_stars"] == 2  # an unstar takes nothing back
    assert _star("never-starred-here", action="unstar").status_code == 404


def test_stars_need_a_known_collection_and_the_write_purpose():
    for key in ("no-such-collection", "Not_A_Key", "x" * 70):
        assert _star(key).status_code == 404, key
    assert web.post("/v1/account/collections/pigean/star",
                    headers=_assertion("user_read", STARRER)).status_code == 403
    assert web.post("/v1/account/collections/pigean/star").status_code in (401, 503)
    assert web.get("/v1/account/stars", headers=_assertion("user_write", STARRER)).status_code == 403
    assert _activity() == []


def test_my_stars_newest_first():
    assert _star("zeta-pigean").status_code == 200
    assert _star("pigean").status_code == 200
    _star("alpha-pigean", "someone-else@example.org")
    con = service_db.connect()
    with con:  # starred within the same second: make the order unambiguous
        con.execute("UPDATE collection_stars SET starred_at = '2026-12-01 10:00:00' WHERE collection_key = 'zeta-pigean'")
        con.execute("UPDATE collection_stars SET starred_at = '2026-12-02 10:00:00' WHERE collection_key = 'pigean'")
    con.close()
    r = web.get("/v1/account/stars", headers=_assertion("user_read", STARRER))
    assert r.status_code == 200, r.text
    mine = r.json()["collections"]
    assert [c["key"] for c in mine] == ["pigean", "zeta-pigean"]
    assert set(mine[0]) == {"key", "title", "kind", "organization", "stars", "starred_at"}
    assert mine[0] == {"key": "pigean", "title": "PIGEAN gene and gene-set associations", "kind": "files",
                       "organization": None, "stars": 1, "starred_at": "2026-12-02T10:00:00Z"}
    other = web.get("/v1/account/stars", headers=_assertion("user_read", "nobody@example.org")).json()
    assert other == {"collections": []}


def test_public_routes_show_counts_never_who_starred():
    _star("pigean")
    _star("pigean", "second.fan@example.org")
    _put_activity("pigean", 0, runs=3)
    listed = _listed()
    assert listed["pigean"]["stars"] == 2 and listed["pigean"]["query_runs_7d"] == 3
    assert listed["zeta-pigean"]["stars"] == 0 and listed["zeta-pigean"]["query_runs_7d"] == 0
    detail = web.get("/v1/collections/pigean")
    assert detail.status_code == 200
    assert detail.json()["stars"] == 2 and detail.json()["query_runs_7d"] == 3
    trending = web.get("/v1/collections/trending")
    for response in (web.get("/v1/collections"), detail, trending, web.get("/v1/collections", params={"sort": "stars"})):
        text = response.text.lower()
        assert "star.gazer" not in text and "second.fan" not in text and "@example.org" not in text


# --- counting query runs ------------------------------------------------------------------------------------

def test_query_runs_are_counted_for_rest_and_graphql():
    assert _run_rest().status_code == 200
    assert _activity("pigean")[0]["query_runs"] == 1
    gql = _run_graphql(TWO_RUNS)
    assert gql.status_code == 200 and "errors" not in gql.json(), gql.text
    runs = {r["collection_key"]: r["query_runs"] for r in _activity()}
    assert runs == {"pigean": 2, "zeta-pigean": 1}
    assert _listed()["pigean"]["query_runs_7d"] == 2

    # Failed queries count nothing: a bad variable (REST 400), an unknown collection, a GraphQL error.
    assert _run_rest(variables={"library": "fixture-v1"}).status_code == 400
    assert _run_rest(key="no-such-collection").status_code == 404
    failed = _run_graphql('query($v: JSON) { a: runQuery(collection: "pigean", query: "%s", variables: $v) '
                          'b: runQuery(collection: "pigean", query: "no-such-query", variables: $v) }' % QUERY)
    assert failed.status_code == 400
    assert {r["collection_key"]: r["query_runs"] for r in _activity()} == {"pigean": 2, "zeta-pigean": 1}


def test_a_failure_to_count_never_fails_the_query(monkeypatch):
    def broken(*_a, **_k):
        raise RuntimeError("the counter table is unavailable")
    monkeypatch.setattr(stars, "_bump", broken)
    rest = _run_rest()
    assert rest.status_code == 200 and rest.json()["rows"], rest.text
    gql = _run_graphql(TWO_RUNS)
    assert gql.status_code == 200 and gql.json()["data"]["a"]["rows"], gql.text
    assert _activity() == []


# --- trending -----------------------------------------------------------------------------------------------

def test_trending_window_score_and_order():
    _put_activity("pigean", 0, runs=4)               # today
    _put_activity("pigean", 6, runs=1, new_stars=1)  # the window's first day (7 days: today and 6 before); its
    # new_stars counter is a record only: trending counts stars that still stand, from collection_stars
    _put_activity("pigean", 7, runs=100)             # outside it
    _put_activity("zeta-pigean", 1, runs=5)
    _put_activity("alpha-pigean", 2, runs=10)
    _put_activity("never-listed", 0, runs=1000)      # not a listed collection: never shown
    _star("zeta-pigean")                             # a new star today (5), and the star breaks the tie at 10

    r = web.get("/v1/collections/trending")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["window_days"] == 7
    got = [(c["key"], c["query_runs"], c["new_stars"], c["score"], c["stars"]) for c in body["collections"]]
    # zeta and alpha-pigean score 10 and zeta's star breaks the tie; pigean has 5 runs and no standing star.
    assert got == [("zeta-pigean", 5, 1, 10, 1), ("alpha-pigean", 10, 0, 10, 0), ("pigean", 5, 0, 5, 0)]
    assert set(body["collections"][0]) == {"key", "title", "kind", "organization", "stars", "query_runs",
                                           "new_stars", "score"}

    one_day = web.get("/v1/collections/trending", params={"days": 1}).json()
    assert [(c["key"], c["score"]) for c in one_day["collections"]] == [("zeta-pigean", 5), ("pigean", 4)]
    wide = web.get("/v1/collections/trending", params={"days": 8, "limit": 1}).json()
    assert wide["window_days"] == 8 and [(c["key"], c["score"]) for c in wide["collections"]] == [("pigean", 105)]
    for params in ({"days": 0}, {"days": 91}, {"limit": 0}, {"limit": 51}):
        assert web.get("/v1/collections/trending", params=params).status_code == 422, params


def test_trending_leaves_out_score_zero_and_ties_go_by_key():
    assert web.get("/v1/collections/trending").json() == {"window_days": 7, "collections": []}
    _star("zeta-pigean")
    _star("zeta-pigean", action="unstar")  # a star taken back no longer counts: new stars never exceed stars
    _put_activity("alpha-pigean", 0, runs=5)
    keys = [c["key"] for c in web.get("/v1/collections/trending").json()["collections"]]
    assert keys == ["alpha-pigean"]


def test_sort_options(collections):
    def order(sort=None):
        params = {"sort": sort} if sort else {}
        r = web.get("/v1/collections", params=params)
        assert r.status_code == 200, r.text
        return [c["id"] for c in r.json()["collections"]]

    assert order() == collections  # by key
    _star("zeta-pigean")
    _star("zeta-pigean", "b@example.org")
    _star("pigean")
    assert order("stars") == ["zeta-pigean", "pigean", "alpha-pigean"]
    assert order("name") == ["zeta-pigean", "pigean", "alpha-pigean"]  # aardvark, PIGEAN, Zebra
    _put_activity("alpha-pigean", 0, runs=50)
    assert order("trending") == ["alpha-pigean", "zeta-pigean", "pigean"]  # 50; 2 stars x 5; 1 star x 5, fewer stars

    con = service_db.connect()
    with con:
        for key, when in (("alpha-pigean", "2026-01-01 00:00:00"), ("pigean", "2026-03-01 00:00:00"),
                          ("zeta-pigean", "2026-02-01 00:00:00")):
            con.execute("UPDATE collection_releases SET published_at = ? WHERE collection_key = ?", (when, key))
    con.close()
    assert order("recent") == ["pigean", "zeta-pigean", "alpha-pigean"]
    bad = web.get("/v1/collections", params={"sort": "popular"})
    assert bad.status_code == 400 and "trending, stars, recent, name" in bad.json()["detail"]


def test_trending_is_not_taken_for_a_collection_key():
    assert web.get("/v1/collections/trending").json()["window_days"] == 7
    assert web.get("/v1/collections/pigean").json()["id"] == "pigean"


def test_window_start_counts_today_as_one_day():
    assert stars.window_start(1, "2026-12-06") == "2026-12-06"
    assert stars.window_start(7, "2026-12-06") == "2026-11-30"
    assert stars.window_start(90, "2026-03-01") == "2025-12-02"


# --- the schema ---------------------------------------------------------------------------------------------

def test_migration_015_matches_the_sqlite_schema():
    sys.path.insert(0, str(ROOT / "scripts"))
    try:
        import migrate
    finally:
        sys.path.pop(0)
    statements, requires_empty = migrate.parse_migration(ROOT / "schema" / "migrations" / "015_stars_and_activity.sql")
    assert not requires_empty and len(statements) == 2
    con = service_db.connect()
    try:
        for statement in statements:
            table = re.match(r"CREATE TABLE IF NOT EXISTS (\w+) \(", statement).group(1)
            mysql_columns = {line.split()[0] for line in statement.splitlines()[1:]
                             if line.strip() and not line.strip().startswith(("PRIMARY", "KEY", ")"))}
            sqlite_columns = {r[1] for r in con.execute(f"PRAGMA table_info({table})")}
            assert mysql_columns == sqlite_columns == migrate.REQUIRED_COLUMNS[table], table
            primary = re.search(r"PRIMARY KEY \(([^)]*)\)", statement).group(1).replace(" ", "").split(",")
            assert primary == migrate.REQUIRED_PRIMARY_KEYS[table]
            sqlite_pk = [r[1] for r in sorted(con.execute(f"PRAGMA table_info({table})"), key=lambda r: r[5]) if r[5]]
            assert sqlite_pk == primary, table
    finally:
        con.close()
    assert "ON DUPLICATE KEY UPDATE query_runs = query_runs + ?" in service_db.Dialect("mysql").bump_activity
