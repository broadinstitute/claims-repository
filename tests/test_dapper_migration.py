"""DAPPER version migrations (service/dapper_migration.py, docs/dapper-version-migration.md).

The situation these tests recreate is the real one: objects and served claims minted under an older vendored DAPPER
(0.3.0-a1, kept in vendor/dapper-archive), read by a build that vendors a newer one. Old deposits are written into
the database as the old service stored them; old served claims are served while the service mints with the archived
identity module. A migration must then explain every id that changes, keep every old id resolving to the bytes it
was published with, point it at its replacement, rebuild object releases, and be safe to resume or run again.
"""
from __future__ import annotations

import json
import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from service import dapper_migration as dmig
from service import db as service_db
from service.app import app
from service.collections import identity as idn
from service.collections import identity_versions as iv
from service.collections import objects as cobjects
from service.collections import serve as cserve
from service.collections.manifest import load_collection, load_release
from service.collections.publish import publish

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures"
OLD_ACCOUNT = json.loads((FIX / "migration" / "reveal-scientific-account.0.3.0-a1.dapper.json").read_text())
OLD = "0.3.0-a1"
QUERY = "top-genes-with-sets"
VARIABLES = {"trait": "FIXPHENO", "library": "fixture-v1", "priorMax": 100.0, "topGenes": 5, "setsPerGene": 1}
client = TestClient(app)


@pytest.fixture()
def fresh_db(monkeypatch):
    path = str(Path(tempfile.mkdtemp()) / "migration.db")
    monkeypatch.setattr(service_db, "DB_PATH", path)
    cserve._CONTEXTS.clear()
    return path


def _con():
    return service_db.connect()


def _archived(version=OLD) -> iv.DapperVersion:
    return next(v for v in iv.archived() if v.version == version)


def _mint_as(version: str):
    """idn.mint as the service minted under an older vendored DAPPER."""
    v = _archived(version)

    def mint(class_name, payload):
        content = {k: val for k, val in payload.items() if k != "id" and val is not None}
        return {"id": v.mint_id(class_name, content), **content}
    return mint


# --- helpers that put old data in place, the way the old service stored it --------------------------------------

def _register_objects_collection(con, key: str) -> dict:
    record = {"kind": "objects", "templates": [], "queries": {}, "manifest_file_id": None, "vocabulary_file_ids": [],
              "mappings": {}, "vocabulary": {},
              "manifest": {"collection": key, "kind": "objects", "title": f"Migration test ({key})",
                           "methods": ["deposit"], "dapper_profile": OLD, "queries": [],
                           "object_kinds": {"ScientificAccount": {"fields": {"title": {"slot": "name"}}}}}}
    with con:
        con.execute("INSERT INTO object_collections (collection_key, definition) VALUES (?, ?)",
                    (key, json.dumps(record)))
        con.execute(f"{con.dialect.insert_or_ignore} collections (collection_key, title) VALUES (?, ?)",
                    (key, record["manifest"]["title"]))
    return record


def _old_deposit(con, document: dict, collection: str | None = None, release: str | None = None) -> str:
    """Store a document as the service did before DAPPER versions were recorded: objects, references, the deposit
    with no dapper_version, its edges, and membership of the release it went into."""
    from service import api_keys
    from service.refs import dapper_refs

    nodes = [(r["id"], idn.class_of(r["id"]), r) for g, rs in document.items() if not g.endswith("_edges") for r in rs]
    edges = [(g, e) for g, rs in document.items() if g.endswith("_edges") for e in rs]
    with con:
        for oid, cls, doc in nodes:
            con.execute(f"{con.dialect.insert_or_ignore} dapper_objects (id, class_name, identity_profile, payload) "
                        "VALUES (?, ?, ?, ?)", (oid, cls, idn.PROFILE, idn.canonical(doc)))
            for ref in dapper_refs(doc):
                con.execute(con.dialect.insert_ref, (oid, ref))
        dep = api_keys.new_deposit_id()
        con.execute("INSERT INTO deposits (deposit_id, key_id, received_at, object_count, collection_key, "
                    "release_version) VALUES (?, 'key_old', datetime('now'), ?, ?, ?)",
                    (dep, len(nodes), collection, release))
        con.executemany("INSERT INTO deposit_objects (deposit_id, object_id, status) VALUES (?, ?, 'created')",
                        [(dep, oid) for oid, _, _ in nodes])
        cls_of = {"used_edges": "Used"}
        con.executemany("INSERT INTO deposit_edges (deposit_id, seq, class_name, subject_id, object_id, payload) "
                        "VALUES (?, ?, ?, ?, ?, ?)", [(dep, i, cls_of[g], e["subject"], e["object"], idn.canonical(e))
                                                       for i, (g, e) in enumerate(edges)])
        if collection and release:
            defn = cobjects.definition(con, collection)
            cobjects.add_objects(con, collection, release, defn, dep,
                                 [{"id": oid, "class_name": cls, "document": doc} for oid, cls, doc in nodes])
    return dep


def _open(con, key, version):
    with con:
        con.execute("INSERT INTO object_releases (collection_key, version, state, definition, opened_at, opened_by) "
                    "VALUES (?, ?, 'open', ?, datetime('now'), 'key_old')",
                    (key, version, json.dumps(cobjects.definition(con, key))))


def _plan(**kw) -> dict:
    con = _con()
    try:
        run = dmig.create(con, "tests")
    finally:
        con.close()
    return dmig.plan(run["migration_id"], **kw)


def _apply(run, **kw) -> dict:
    return dmig.apply(run["migration_id"], **kw)


def _account_id(document) -> str:
    return document["scientific_accounts"][0]["id"]


# --- the converter chain ------------------------------------------------------------------------------------------

def test_every_archived_version_reaches_the_current_one():
    info = dmig.version_info()
    assert info["problems"] == []
    assert info["current"]["version"] == idn.DAPPER_VERSION
    for archived in info["archived"]:
        assert info["chains"][archived["version"]][-1] == idn.DAPPER_VERSION


def test_a_missing_converter_step_is_named(monkeypatch):
    steps = dict(dmig.converter().STEPS)
    steps.pop(OLD)
    monkeypatch.setattr(dmig.converter(), "STEPS", steps)
    with pytest.raises(dmig.MigrationError, match=f"no step from {OLD}"):
        dmig.chain(OLD)


def test_the_old_fixture_is_minted_under_0_3_0_a1():
    nodes = [(r["id"], idn.class_of(r["id"]), {k: v for k, v in r.items() if k != "id"})
             for g, rs in OLD_ACCOUNT.items() if not g.endswith("_edges") for r in rs]
    assert dmig.minted_under(nodes) == OLD


# --- deposits -----------------------------------------------------------------------------------------------------

def test_an_old_deposit_is_converted_and_its_old_ids_keep_resolving(fresh_db):
    con = _con()
    try:
        _register_objects_collection(con, "reveal-test")
        _open(con, "reveal-test", "2026.12.0")
        dep = _old_deposit(con, OLD_ACCOUNT, "reveal-test", "2026.12.0")
    finally:
        con.close()
    old_account = _account_id(OLD_ACCOUNT)

    planned = _plan(scan=True)
    plan = planned["plan"]
    assert planned["state"] == "planned" and plan["ready"]
    assert plan["deposits"]["migrated"] == 1 and plan["deposits"]["refused"] == 0
    assert plan["deposits"]["from_versions"] == {OLD: 1}
    assert any("account_kind set to" in n["note"] for n in plan["deposits"]["notes"])
    assert plan["scan"]["uncovered"] == {}, plan["scan"]
    con = _con()
    try:  # planning wrote nothing but its own row
        assert con.execute("SELECT COUNT(*) AS n FROM object_id_aliases").fetchone()["n"] == 0
        assert con.execute("SELECT COUNT(*) AS n FROM deposits").fetchone()["n"] == 1
    finally:
        con.close()

    applied = _apply(planned)
    assert applied["state"] == "applied", applied["error"]
    con = _con()
    try:
        new_account = dmig.resolve(con, old_account)
        assert new_account and new_account != old_account, json.dumps(applied["apply"]["deposits"])[:1500]
        new = json.loads(con.execute("SELECT payload FROM dapper_objects WHERE id = ?", (new_account,)).fetchone()["payload"])
        assert new["account_kind"] in ("REPORT", "APPRAISAL")
        assert idn.verify({"id": new_account, **{k: v for k, v in new.items() if k != "id"}})
        mig = con.execute("SELECT * FROM deposits WHERE migration_id IS NOT NULL").fetchone()
        assert mig["migrated_from"] == dep and mig["dapper_version"] == idn.DAPPER_VERSION
        # The open release now holds the new ids, not the old ones.
        members = {r["object_id"] for r in con.execute(
            "SELECT object_id FROM release_objects WHERE collection_key = 'reveal-test' AND version = '2026.12.0'")}
        assert new_account in members and old_account not in members
        assert con.execute("SELECT dapper_version FROM object_versions WHERE object_id = ?",
                           (old_account,)).fetchone()["dapper_version"] == OLD
    finally:
        con.close()

    old = client.get(f"/v1/objects/{old_account}").json()
    assert old["id"] == old_account and old["deprecated_by"] == new_account and old["id_status"] == "superseded"
    assert "account_kind" not in old  # the bytes it was published with
    assert client.get(f"/v1/objects/{new_account}").json()["supersedes"] == [old_account]
    followed = client.get(f"/v1/objects/{old_account}?follow=1", follow_redirects=False)
    assert followed.status_code == 307 and followed.headers["location"].endswith(new_account)
    html = client.get(f"/v1/objects/{old_account}", headers={"accept": "text/html"}).text
    assert "A DAPPER migration replaced this id" in html and new_account in html

    # Running a migration again changes nothing.
    again = _plan(scan=False)
    assert again["plan"]["deposits"]["migrated"] == 0 and again["plan"]["deposits"]["already"] >= 1
    con = _con()
    try:
        before = con.execute("SELECT COUNT(*) AS n FROM object_id_aliases").fetchone()["n"]
        _apply(again)
        assert con.execute("SELECT COUNT(*) AS n FROM object_id_aliases").fetchone()["n"] == before
        assert con.execute("SELECT COUNT(*) AS n FROM deposits WHERE migration_id IS NOT NULL").fetchone()["n"] == 1
    finally:
        con.close()


def test_a_closed_release_gets_a_successor_under_the_version_an_admin_names(fresh_db):
    con = _con()
    try:
        _register_objects_collection(con, "reveal-closed")
        _open(con, "reveal-closed", "2026.12.0")
        _old_deposit(con, OLD_ACCOUNT, "reveal-closed", "2026.12.0")
        status, _ = cobjects.close_release(con, {"kind": "migration", "migration_id": "setup"}, "reveal-closed",
                                           "2026.12.0")
        old_release = status["release_id"]
    finally:
        con.close()
    planned = _plan(scan=False)
    entry = next(e for e in planned["plan"]["object_releases"] if e["collection"] == "reveal-closed")
    assert entry["outcome"] == "successor" and entry["needs_version"] and entry["members_replaced"] >= 1
    assert planned["plan"]["needs_release_versions"] == ["reveal-closed"] and planned["plan"]["blockers"] == []
    with pytest.raises(dmig.MigrationError, match="name the successor release version for reveal-closed"):
        _apply(planned)
    applied = _apply(planned, release_versions={"reveal-closed": "2026.12.1"})
    assert applied["state"] == "applied", applied["error"]
    con = _con()
    try:
        succ = con.execute("SELECT * FROM object_releases WHERE collection_key = 'reveal-closed' AND version = "
                           "'2026.12.1'").fetchone()
        assert succ["state"] == "closed"
        assert json.loads(succ["definition"])["manifest"]["dapper_profile"] == idn.DAPPER_VERSION
        current = con.execute("SELECT current_release_id FROM collections WHERE collection_key = 'reveal-closed'"
                              ).fetchone()["current_release_id"]
        assert current == succ["release_id"] != old_release
        doc = json.loads(con.execute("SELECT document FROM collection_releases WHERE release_id = ?",
                                     (current,)).fetchone()["document"])
        assert doc["result_collections"][0]["was_revision_of"] == old_release
        members = {r["object_id"] for r in con.execute(
            "SELECT object_id FROM release_objects WHERE collection_key = 'reveal-closed' AND version = '2026.12.1'")}
        old_members = {r["object_id"] for r in con.execute(
            "SELECT object_id FROM release_objects WHERE collection_key = 'reveal-closed' AND version = '2026.12.0'")}
        assert len(members) == len(old_members)
        assert dmig.resolve(con, _account_id(OLD_ACCOUNT)) in members
        assert _account_id(OLD_ACCOUNT) in old_members  # the closed release is never edited
        outcome = con.execute("SELECT * FROM collection_dapper_versions WHERE collection_key = 'reveal-closed'"
                              ).fetchone()
        assert outcome["outcome"] == "migrated" and outcome["successor_version"] == "2026.12.1"
    finally:
        con.close()


def test_a_document_the_converter_refuses_blocks_its_collection_and_keeps_its_ids(fresh_db, monkeypatch):
    con = _con()
    try:
        _register_objects_collection(con, "reveal-refused")
        _open(con, "reveal-refused", "2026.12.0")
        _old_deposit(con, OLD_ACCOUNT, "reveal-refused", "2026.12.0")
    finally:
        con.close()
    conv = dmig.converter()

    def refuse(doc, from_version, *a, **k):
        raise conv.Refusal(["a CausalStep with no subject cannot become a CausalLink"])
    monkeypatch.setattr(conv, "migrate", refuse)
    planned = _plan(scan=False)
    plan = planned["plan"]
    assert plan["deposits"]["refused"] == 1
    assert plan["deposits"]["refusals"][0]["problems"] == ["a CausalStep with no subject cannot become a CausalLink"]
    assert plan["blocked_collections"][0]["collection"] == "reveal-refused"
    applied = _apply(planned)
    assert applied["state"] == "applied"
    con = _con()
    try:
        assert con.execute("SELECT COUNT(*) AS n FROM object_id_aliases").fetchone()["n"] == 0
        assert con.execute("SELECT COUNT(*) AS n FROM deposits WHERE migration_id IS NOT NULL").fetchone()["n"] == 0
    finally:
        con.close()


# --- served collection claims -------------------------------------------------------------------------------------

def _publish_pigean():
    col = load_collection(FIX / "collections" / "pigean")
    spec, base = load_release(FIX / "collections" / "pigean-fixture-release.yaml")
    con = _con()
    try:
        return publish(con, col, spec, base)
    finally:
        con.close()


def _serve_under_old_dapper(monkeypatch) -> list[str]:
    """Serve claims while the service mints with the archived 0.3.0-a1 identity, as it did before the upgrade."""
    with monkeypatch.context() as m:
        m.setattr(idn, "mint", _mint_as(OLD))
        cserve._CONTEXTS.clear()
        body = client.post(f"/v1/collections/pigean/queries/{QUERY}:run", json={"variables": VARIABLES}).json()
    cserve._CONTEXTS.clear()
    ids = [c["id"] for r in body["rows"] for c in r["claims"].values()]
    ids += [s["edge"]["claims"][k]["id"] for r in body["rows"] for s in r["sets"] for k in s["edge"]["claims"]]
    assert ids
    return ids


def _graphql_claim(claim_id):
    return client.post("/v1/graphql", json={"query": "query($id: ID!) { claim(id: $id) { id } }",
                                            "variables": {"id": claim_id}}).json()


def test_served_claims_are_reminted_and_aliased(fresh_db, monkeypatch):
    _publish_pigean()
    old_ids = _serve_under_old_dapper(monkeypatch)
    changed = [i for i in old_ids if i.startswith("dapper:Claim.")]
    # Under the new DAPPER the old ids no longer render: the situation a migration resolves.
    assert "template drift" in json.dumps(_graphql_claim(changed[0]).get("errors"))

    con = _con()
    try:
        recorded = [r["claim_id"] for r in con.execute("SELECT claim_id FROM result_claims")]
    finally:
        con.close()
    assert set(old_ids) <= set(recorded)
    old_ids = recorded

    planned = _plan(scan=True)
    claims = planned["plan"]["claims"]
    assert claims["drift"] == 0 and claims["render_error"] == 0, claims["samples"]
    assert claims["migrated"] == len(recorded)
    assert planned["plan"]["scan"]["uncovered"] == {}, planned["plan"]["scan"]
    assert claims["by_collection"]["pigean"]["from_versions"] == {OLD: claims["migrated"]}
    assert {"Claim", "EvidenceItem"} <= set(claims["objects_replaced"])  # `name` is no longer hashed
    assert all(e["outcome"] == "checked" for e in planned["plan"]["releases"])

    applied = _apply(planned)
    assert applied["state"] == "applied", applied["error"]
    con = _con()
    try:
        for old in set(old_ids):
            new = dmig.resolve(con, old)
            assert new and new != old
            rc = cserve.served_claim(con, new)
            assert rc is not None and cserve.render_claim(con, rc)["id"] == new
            assert cserve.served_claim(con, old) is None
        # Every object an old claim points at is stored, and the new claim points at its replacement (or at it,
        # when its id did not change).
        old_doc = json.loads(con.execute("SELECT payload FROM dapper_objects WHERE id = ?", (changed[0],)).fetchone()["payload"])
        new_doc = json.loads(con.execute("SELECT payload FROM dapper_objects WHERE id = ?",
                                         (dmig.resolve(con, changed[0]),)).fetchone()["payload"])
        for slot in ("proposition", "has_evidence", "has_score"):
            olds = old_doc.get(slot) if isinstance(old_doc.get(slot), list) else [old_doc.get(slot)]
            news = new_doc.get(slot) if isinstance(new_doc.get(slot), list) else [new_doc.get(slot)]
            for o, n in zip(olds, news):
                if o is None:
                    continue
                assert con.execute("SELECT 1 FROM dapper_objects WHERE id = ?", (o,)).fetchone()
                assert (dmig.resolve(con, o) or o) == n
    finally:
        con.close()
    # The old id serves its stored bytes, not a drift error, and names its replacement.
    assert not _graphql_claim(changed[0]).get("errors")
    assert client.get(f"/v1/objects/{changed[0]}").json()["deprecated_by"]
    # The new build serves the new ids from now on.
    body = client.post(f"/v1/collections/pigean/queries/{QUERY}:run", json={"variables": VARIABLES}).json()
    con = _con()
    try:
        served_now = {c["id"] for r in body["rows"] for c in r["claims"].values()}
        assert served_now <= {dmig.resolve(con, o) for o in old_ids}
    finally:
        con.close()


def test_a_deposit_referencing_a_replaced_claim_is_reminted(fresh_db, monkeypatch):
    _publish_pigean()
    old_claim = next(i for i in _serve_under_old_dapper(monkeypatch) if i.startswith("dapper:Claim."))
    evidence = idn.mint("EvidenceItem", {"explanation": "Cites a repository claim.", "source_claims": [old_claim]})
    r = client.post("/v1/deposits", json={"objects": [evidence]})
    assert r.status_code == 200, r.text
    planned = _plan(scan=False)
    assert planned["plan"]["deposits"]["cascade"] == 1, json.dumps(planned["plan"]["deposits"])[:2000]
    _apply(planned)
    con = _con()
    try:
        new_evidence = dmig.resolve(con, evidence["id"])
        doc = json.loads(con.execute("SELECT payload FROM dapper_objects WHERE id = ?", (new_evidence,)).fetchone()["payload"])
        assert doc["source_claims"] == [dmig.resolve(con, old_claim)]
        alias = con.execute("SELECT reason FROM object_id_aliases WHERE old_id = ?", (evidence["id"],)).fetchone()
        assert alias["reason"] == "cascade"
    finally:
        con.close()


def test_an_interrupted_apply_resumes_and_ends_where_an_uninterrupted_one_would(fresh_db, monkeypatch):
    _publish_pigean()
    old_ids = set(_serve_under_old_dapper(monkeypatch))
    con = _con()
    try:
        _register_objects_collection(con, "reveal-resume")
        _open(con, "reveal-resume", "2026.12.0")
        _old_deposit(con, OLD_ACCOUNT, "reveal-resume", "2026.12.0")
    finally:
        con.close()
    planned = _plan(scan=False)
    calls = []

    def cancel_once(phase, detail):
        calls.append(phase)
        if phase == "claims" and calls.count("claims") == 1:
            c = _con()
            try:
                dmig.request_cancel(c, planned["migration_id"])
            finally:
                c.close()
    stopped = _apply(planned, progress=cancel_once)
    assert stopped["state"] == "cancelled"
    resumed = _apply(planned)
    assert resumed["state"] == "applied", resumed["error"]
    con = _con()
    try:
        assert all(dmig.resolve(con, o) for o in old_ids)
        assert dmig.resolve(con, _account_id(OLD_ACCOUNT))
        assert con.execute("SELECT COUNT(*) AS n FROM deposits WHERE migration_id IS NOT NULL").fetchone()["n"] == 1
    finally:
        con.close()


def test_one_run_at_a_time_and_only_a_planned_run_applies(fresh_db):
    con = _con()
    try:
        run = dmig.create(con, "tests")
    finally:
        con.close()
    with pytest.raises(dmig.MigrationError, match="plan it first"):
        dmig.apply(run["migration_id"])
    con = _con()
    try:
        with con:
            con.execute("UPDATE dapper_migrations SET state = 'applying', heartbeat_at = ? WHERE migration_id = ?",
                        (dmig._now(), run["migration_id"]))
        other = dmig.create(con, "tests")
    finally:
        con.close()
    with pytest.raises(dmig.MigrationError, match="is applying"):
        dmig.plan(other["migration_id"])


def test_an_old_id_resolves_in_one_hop_after_two_migrations(fresh_db):
    con = _con()
    try:
        with con:
            con.execute("INSERT INTO object_id_aliases VALUES ('dapper:Claim.a', 'dapper:Claim.b', 'x', 'y', 'remint', "
                        "'m1', '2026-01-01 00:00:00')")
        run = dmig._Run(con, {"migration_id": "m2", "release_versions": {}, "plan": {}, "progress": {}, "apply": None},
                       "apply")
        with con:
            run.add_aliases({"dapper:Claim.b": "dapper:Claim.c"}, "y", "remint")
        assert dmig.superseded(con, ["dapper:Claim.a"]) == {"dapper:Claim.a": "dapper:Claim.c"}
        assert dmig.resolve(con, "dapper:Claim.a") == "dapper:Claim.c"
    finally:
        con.close()


def test_a_stalled_plan_can_be_planned_again(fresh_db):
    con = _con()
    try:
        run = dmig.create(con, "tests")
        with con:
            con.execute("UPDATE dapper_migrations SET state = 'planning', heartbeat_at = '2026-01-01 00:00:00' "
                        "WHERE migration_id = ?", (run["migration_id"],))
        assert dmig.get(con, run["migration_id"])["stalled"]
    finally:
        con.close()
    replanned = dmig.plan(run["migration_id"], scan=False)
    assert replanned["state"] == "planned" and replanned["targets_vendored"]
    assert replanned["created_at"].endswith("Z")


# --- the admin API (what the console calls) -----------------------------------------------------------------------

SECRET = "test-gateway-secret-at-least-32-characters"


def _admin(method, path, purpose, body=None):
    import time
    import uuid

    import jwt
    now = int(time.time())
    token = jwt.encode({"iss": "claims-admin", "aud": "claims-api", "iat": now, "exp": now + 120,
                        "jti": str(uuid.uuid4()), "sub": "admin@example.org", "purpose": purpose,
                        "email": "admin@example.org", "email_verified": True}, SECRET, algorithm="HS256")
    return client.request(method, f"/v1/admin/api/{path}", json=body, headers={"Authorization": f"Bearer {token}"})


def test_the_console_plans_applies_and_cancels_through_the_admin_api(fresh_db, monkeypatch):
    from service import admin_gateway
    monkeypatch.setattr(admin_gateway, "SECRET", SECRET)
    con = _con()
    try:
        _register_objects_collection(con, "reveal-api")
        _open(con, "reveal-api", "2026.12.0")
        _old_deposit(con, OLD_ACCOUNT, "reveal-api", "2026.12.0")
    finally:
        con.close()

    assert _admin("POST", "dapper/migrations", "admin_read").status_code in (401, 403)  # writes need admin_write
    created = _admin("POST", "dapper/migrations", "admin_write", {})
    assert created.status_code == 202, created.text
    mid = created.json()["migration_id"]
    dmig.wait(mid, timeout=60)
    run = _admin("GET", f"dapper/migrations/{mid}", "admin_read").json()
    assert run["state"] == "planned" and run["plan"]["deposits"]["migrated"] == 1 and run["plan"]["scan"]

    overview = _admin("GET", "dapper", "admin_read").json()
    assert overview["versions"]["current"]["version"] == idn.DAPPER_VERSION
    assert overview["runs"][0]["migration_id"] == mid

    applied = _admin("POST", f"dapper/migrations/{mid}/apply", "admin_write", {"release_versions": {}})
    assert applied.status_code == 202, applied.text
    dmig.wait(mid, timeout=60)
    run = _admin("GET", f"dapper/migrations/{mid}", "admin_read").json()
    assert run["state"] == "applied" and run["apply"]["deposits"]["migrated"] == 1
    # an applied run is not planned again, and says why
    again = _admin("POST", f"dapper/migrations/{mid}/plan", "admin_write", {})
    assert again.status_code == 409 and "start a new migration" in again.json()["detail"]
    assert _admin("POST", "dapper/migrations/mig_000000000000000000000000/cancel", "admin_write", {}).status_code == 404
    con = _con()
    try:
        events = [r["event"] for r in con.execute("SELECT event FROM admin_auth_events WHERE event LIKE 'dapper_%'")]
    finally:
        con.close()
    assert {"dapper_migration_created", "dapper_migration_applied"} <= set(events)


def test_after_applying_nothing_is_left_uncovered(fresh_db, monkeypatch):
    _publish_pigean()
    _serve_under_old_dapper(monkeypatch)
    con = _con()
    try:
        _register_objects_collection(con, "reveal-scan")
        _open(con, "reveal-scan", "2026.12.0")
        _old_deposit(con, OLD_ACCOUNT, "reveal-scan", "2026.12.0")
    finally:
        con.close()
    first = _plan(scan=True)
    assert first["plan"]["scan"]["uncovered"] == {}
    assert _apply(first)["state"] == "applied"
    again = _plan(scan=True)["plan"]
    assert again["scan"]["uncovered"] == {} and again["scan"]["replaced"] > 0
    assert again["claims"]["migrated"] == 0 and again["deposits"]["migrated"] == 0


def test_a_stalled_apply_resumes_from_its_cursor(fresh_db, monkeypatch):
    _publish_pigean()
    _serve_under_old_dapper(monkeypatch)
    planned = _plan(scan=False)
    mid = planned["migration_id"]

    class Killed(BaseException):
        """The process dies mid-apply: nothing after this point runs, not even the run's own error handling."""

    def die(phase, detail):
        if phase == "deposits":
            raise Killed()
    with pytest.raises(Killed):
        _apply(planned, progress=die)
    con = _con()
    try:
        with con:  # as the row looks once its heartbeat is old
            con.execute("UPDATE dapper_migrations SET state = 'applying', heartbeat_at = '2026-01-01 00:00:00' "
                        "WHERE migration_id = ?", (mid,))
        run = dmig.get(con, mid)
    finally:
        con.close()
    assert run["stalled"] and run["apply"] is None and run["progress"]["mode"] == "apply"
    seen = []
    resumed = _apply(planned, progress=lambda phase, detail: seen.append(phase))
    assert resumed["state"] == "applied", resumed["error"]
    assert "claims" not in seen  # the cursor says the claims were done
