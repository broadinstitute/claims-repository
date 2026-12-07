"""Prefixes per collection, identifier links and collection membership (docs/prefixes.md)."""
from __future__ import annotations

import json
import shutil
import tempfile
import time
import uuid
from pathlib import Path

import jwt
import pytest
from fastapi.testclient import TestClient

from service import admin_gateway
from service import api_keys
from service import db as service_db
from service import prefixes as pfx
from service.app import app
from service.collections import identity as cidn
from service.collections import objects
from service.collections.manifest import ManifestError, load_collection

ROOT = Path(__file__).resolve().parent.parent
CATALOG = ROOT / "tests" / "fixtures" / "collections" / "catalog-test"
client = TestClient(app)        # conftest gives this one the session's deposit key
MGI = "http://www.informatics.jax.org/accession/MGI:"
MGI_OTHER = "https://identifiers.org/mgi/MGI:"


@pytest.fixture(scope="module", autouse=True)
def isolated_db():
    saved = service_db.DB_PATH
    service_db.DB_PATH = str(Path(tempfile.mkdtemp()) / "prefixes.db")
    yield service_db.DB_PATH
    service_db.DB_PATH = saved


def _con():
    return service_db.connect()


def _rows(sql, params=()):
    con = _con()
    try:
        return [dict(r) for r in con.execute(sql, params).fetchall()]
    finally:
        con.close()


def _register(tmp: Path, key: str, prefixes: dict | None = None) -> None:
    """An object collection `key` (a copy of catalog-test), registered, granted to the session key, one open release."""
    col = tmp / key
    shutil.copytree(CATALOG, col)
    text = (col / "collection.yaml").read_text().replace("collection: catalog-test", f"collection: {key}")
    if prefixes:
        text += "\nprefixes:\n" + "".join(f"  {p}: {e}\n" for p, e in prefixes.items())
    (col / "collection.yaml").write_text(text)
    con = _con()
    try:
        objects.register(con, load_collection(col), prefix="")
        with con:
            api_keys.grant(con, _key_id(con), key, "tests")
    finally:
        con.close()
    assert client.post(f"/v1/collections/{key}/releases", json={"version": "1"}).status_code == 201


def _key_id(con):
    import hashlib

    return con.execute("SELECT key_id FROM api_keys WHERE key_sha256 = ?",
                       (hashlib.sha256(client.headers["X-API-Key"].encode()).hexdigest(),)).fetchone()["key_id"]


def _deposit(key, document):
    return client.post("/v1/deposits", json={"collection": key, "document": document})


def _prop(statement, *entities):
    """A KnowledgeGap: its about_entities slot holds identifiers (uriorcurie)."""
    return cidn.mint("KnowledgeGap", {"name": statement, "text": statement, "gap_description": "d",
                                      "gap_kind": "KNOWLEDGE_GAP", "about_entities": list(entities)})


@pytest.fixture(scope="module")
def collections():
    tmp = Path(tempfile.mkdtemp())
    _register(tmp, "pfx-a")
    _register(tmp, "pfx-b")
    _register(tmp, "pfx-manifest", {"GEO": "https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc="})
    return tmp


# --- declaring ------------------------------------------------------------------------------------------------

def test_a_document_declares_prefixes_on_its_collection_and_they_never_enter_the_object(collections):
    node = _prop("Gene MGI:1201673 is studied.", "MGI:1201673")
    got = _deposit("pfx-a", {"prefixes": {"MGI": MGI}, "knowledge_gaps": [node]})
    assert got.status_code == 200, got.text
    assert got.json()["collection"]["prefixes_declared"] == ["MGI"]
    stored = _rows("SELECT payload FROM dapper_objects WHERE id = ?", (node["id"],))[0]["payload"]
    assert "prefixes" not in json.loads(stored) and MGI not in stored  # the address is that of the CURIE as written
    assert cidn.verify(json.loads(stored))
    described = client.get("/v1/collections/pfx-a").json()
    assert described["prefixes"] == {"MGI": MGI} and described["release"] is None
    # Declared once, kept: a later deposit uses it without declaring it, and declaring it again changes nothing.
    later = _prop("Gene MGI:97490 too.", "MGI:97490")
    assert _deposit("pfx-a", {"knowledge_gaps": [later]}).status_code == 200
    again = _deposit("pfx-a", {"prefixes": {"MGI": MGI}, "knowledge_gaps": [later]})
    assert again.status_code == 200 and "prefixes_declared" not in again.json()["collection"]
    history = _rows("SELECT * FROM collection_prefix_history WHERE collection_key = 'pfx-a'")
    assert [(h["prefix"], h["expansion"], h["source"]) for h in history] == [("MGI", MGI, "deposit")]
    assert history[0]["changed_by"] and history[0]["changed_at"] and history[0]["deposit_id"] == got.json()["deposit_id"]


def test_a_curie_needs_a_prefix_its_collection_declares(collections):
    node = _prop("A GEO series.", "GEO:GSE161194")
    refused = _deposit("pfx-a", {"knowledge_gaps": [node]})
    assert refused.status_code == 400
    detail = refused.json()["detail"]
    assert "about_entities holds 'GEO:GSE161194'" in detail and "prefix GEO is not declared in pfx-a" in detail
    assert not _rows("SELECT 1 FROM dapper_objects WHERE id = ?", (node["id"],))
    # Declared by the collection's manifest: accepted there.
    assert _deposit("pfx-manifest", {"knowledge_gaps": [node]}).status_code == 200
    # Reserved DAPPER prefixes, absolute IRIs and URNs need no declaration; prose is never read.
    fine = _prop("GEO:GSE1 in prose, ignored.", "http://purl.obolibrary.org/obo/MONDO_0005148",
                 "urn:dapper:agent:x", "dapper_class:Claim")
    assert _deposit("pfx-a", {"knowledge_gaps": [fine]}).status_code == 200


def test_redefining_a_prefix_two_spellings_and_reserved_prefixes_are_refused(collections):
    node = _prop("Redefinition.", "MGI:1")
    other = _deposit("pfx-a", {"prefixes": {"MGI": MGI_OTHER}, "knowledge_gaps": [node]})
    assert other.status_code == 400 and "MGI" in other.json()["detail"]
    assert MGI in other.json()["detail"] and MGI_OTHER in other.json()["detail"]
    lower = _deposit("pfx-a", {"prefixes": {"mgi": MGI}, "knowledge_gaps": [node]})
    assert lower.status_code == 400 and "one expansion has one spelling" in lower.json()["detail"]
    both = _deposit("pfx-b", {"prefixes": {"GEO": "https://geo/", "geo": "https://geo/"}, "knowledge_gaps": [node]})
    assert both.status_code == 400 and "one expansion has one spelling" in both.json()["detail"]
    reserved = _deposit("pfx-b", {"prefixes": {"dapper": "https://w3id.org/dapper/"}, "knowledge_gaps": [node]})
    assert reserved.status_code == 400 and "reserved for DAPPER" in reserved.json()["detail"]
    alias = _deposit("pfx-b", {"prefixes": {"dp": pfx.reserved()["dapper"]}, "knowledge_gaps": [node]})
    assert alias.status_code == 400 and "one expansion has one spelling" in alias.json()["detail"]
    same = _deposit("pfx-b", {"prefixes": {"dapper": pfx.reserved()["dapper"], "MGI": MGI_OTHER}, "knowledge_gaps": [node]})
    assert same.status_code == 200, same.text
    assert "dapper" not in client.get("/v1/collections/pfx-b").json()["prefixes"]  # reserved ones are never stored
    shape = _deposit("pfx-b", {"prefixes": {"MGI": "not an iri"}, "knowledge_gaps": [node]})
    assert shape.status_code == 400 and "absolute IRI" in shape.json()["detail"]
    flat = client.post("/v1/deposits", json={"collection": "pfx-b", "objects": [node], "prefixes": {"X": "https://x/"}})
    assert flat.status_code == 200 and flat.json()["collection"]["prefixes_declared"] == ["X"]


def test_an_operator_corrects_an_expansion_and_the_history_keeps_both(collections):
    con = _con()
    try:
        with con:
            pfx.declare(con, "pfx-b", {"FIX": "https://wrong.example/"}, by="tests", source="deposit")
            previous = pfx.correct(con, "pfx-b", "FIX", "https://right.example/", by="admin@example.org",
                                   note="the registry moved")
        assert previous == "https://wrong.example/"
        assert pfx.declared(con, "pfx-b")["FIX"] == "https://right.example/"
        history = [h for h in pfx.history(con, "pfx-b") if h["prefix"] == "FIX"]
    finally:
        con.close()
    assert [(h["source"], h["expansion"], h["previous_expansion"]) for h in history] == [
        ("deposit", "https://wrong.example/", None), ("correction", "https://right.example/", "https://wrong.example/")]
    assert history[1]["changed_by"] == "admin@example.org" and history[1]["note"] == "the registry moved"


def test_a_manifest_prefix_follows_the_same_rules(collections, tmp_path):
    col = tmp_path / "pfx-manifest"
    shutil.copytree(collections / "pfx-manifest", col)
    text = (col / "collection.yaml").read_text().replace("acc.cgi?acc=", "acc.cgi?other=")
    (col / "collection.yaml").write_text(text)
    con = _con()
    try:
        with pytest.raises(ManifestError, match="GEO is already declared in pfx-manifest"):
            objects.register(con, load_collection(col), prefix="")
    finally:
        con.close()


def test_published_manifests_backfill_without_refusing(tmp_path):
    con = service_db.connect(str(tmp_path / "backfill.db"))
    try:
        with con:
            for n, (key, prefixes) in enumerate([("files-a", {"HGNC": "https://identifiers.org/hgnc:"}),
                                                 ("files-a", {"HGNC": "https://other/"}),
                                                 ("files-b", {"HGNC": "https://other/", "dapper": "https://w3id/"})]):
                con.execute("INSERT INTO collection_releases (release_id, collection_key, version, manifest, document, "
                            "published_at) VALUES (?, ?, ?, ?, '{}', ?)",
                            (f"dapper:ResultCollection.{n}", key, str(n), json.dumps({"manifest": {"prefixes": prefixes}}),
                             f"2026-01-0{n + 1} 00:00:00"))
        dry = pfx.backfill_from_manifests(con, apply=False)
        assert not pfx.declared(con, "files-a")
        lines = pfx.backfill_from_manifests(con, apply=True)
        assert lines == [l.replace("would declare", "declare") for l in dry]
        assert pfx.declared(con, "files-a") == {"HGNC": "https://identifiers.org/hgnc:"}
        assert pfx.declared(con, "files-b") == {"HGNC": "https://other/"}
        assert any(l.startswith("skip files-a HGNC") for l in lines) and any("skip files-b dapper" in l for l in lines)
    finally:
        con.close()


# --- identifiers ------------------------------------------------------------------------------------------------

def test_identifiers_come_from_the_schema_not_from_prose():
    assert pfx.curie_prefix("MGI:1201673") == "MGI" and pfx.curie_prefix("HGNC.SYMBOL:NOD2") == "HGNC.SYMBOL"
    for value in ("https://example.org/x", "urn:dapper:agent:x", "no colon", "MGI: 1", "mailto:a@b.org"):
        assert pfx.curie_prefix(value) is None, value
    found = dict(pfx.identifiers("Proposition", {"statement": "GO:1 in text", "subject_entity": "MGI:1",
                                                 "relation": "RO:0002"}))
    assert found == {"subject_entity": "MGI:1", "relation": "RO:0002"}
    assert "links" in pfx.identifier_slots("CausalGraph")  # a stored slot: the served map is identifier_links there


# --- serving and membership -------------------------------------------------------------------------------------

def test_an_object_is_served_with_its_collections_and_links(collections):
    node = _prop("Served with links.", "MGI:1201673", "http://purl.obolibrary.org/obo/MONDO_0005148")
    assert _deposit("pfx-a", {"knowledge_gaps": [node]}).status_code == 200
    body = client.get(f"/v1/objects/{node['id']}").json()
    assert body["collections"] == [{"key": "pfx-a", "title": "Test catalog of knowledge gaps and gene sets",
                                    "version": "1"}]
    assert body["links"] == {"MGI:1201673": MGI + "1201673"}  # an absolute IRI is its own link
    assert "links_by_collection" not in body and "prefixes" not in body
    stored = _rows("SELECT payload FROM dapper_objects WHERE id = ?", (node["id"],))[0]["payload"]
    assert "links" not in json.loads(stored) and "collections" not in json.loads(stored)


def test_a_stored_links_slot_is_never_replaced(collections):
    """MechanisticModel has a stored `links` slot: the presentation map is served as identifier_links."""
    variable = "dapper:CausalVariable." + "V" * 32
    model = cidn.mint("MechanisticModel", {
        "description": "A model with a stored links slot.", "variables": [variable],
        "links": [{"link": "dapper:CausalLink." + "L" * 32, "link_type": "DIRECT"}]})
    got = client.post("/v1/deposits", json={"collection": "pfx-a", "objects": [model]})
    assert got.status_code == 200, got.text
    body = client.get(f"/v1/objects/{model['id']}").json()
    assert body["links"] == model["links"]
    assert body["identifier_links"][variable].endswith(f"/v1/objects/{variable}")
    assert body["identifier_links"]["dapper:CausalLink." + "L" * 32]  # inside the inlined MechanisticLink


def test_collections_that_disagree_on_a_prefix_get_links_per_collection(collections, monkeypatch):
    node = _prop("Held by two collections.", "MGI:42", "dapper:Mechanism." + "A" * 32)
    assert _deposit("pfx-a", {"knowledge_gaps": [node]}).status_code == 200
    assert _deposit("pfx-b", {"knowledge_gaps": [node]}).status_code == 200   # pfx-b declares MGI differently
    body = client.get(f"/v1/objects/{node['id']}").json()
    assert [c["key"] for c in body["collections"]] == ["pfx-a", "pfx-b"]
    assert "MGI:42" not in body["links"]
    assert body["links"]["dapper:Mechanism." + "A" * 32].endswith("/v1/objects/dapper:Mechanism." + "A" * 32)
    assert body["links_by_collection"] == {"pfx-a": {"MGI:42": MGI + "42"}, "pfx-b": {"MGI:42": MGI_OTHER + "42"}}

    token = _admin(monkeypatch)
    anonymous = TestClient(app)
    overview = anonymous.get("/v1/admin/api/overview", headers=token).json()
    assert overview["objectsInSeveralCollections"] >= 1
    several = anonymous.get("/v1/admin/api/objects/in-several-collections", headers=token).json()
    row = next(r for r in several["rows"] if r["id"] == node["id"])
    assert {c["key"] for c in row["collections"]} == {"pfx-a", "pfx-b"} and row["className"] == "KnowledgeGap"
    report = anonymous.get("/v1/admin/api/prefix-disagreements", headers=token).json()
    assert {"prefix": "MGI", "expansions": {"pfx-a": MGI, "pfx-b": MGI_OTHER}} in report["conflicts"]
    flagged = next(o for o in report["objects"] if o["id"] == node["id"])
    assert flagged["disagreements"] == [{"prefix": "MGI", "expansions": {"pfx-a": MGI, "pfx-b": MGI_OTHER},
                                         "curies": ["MGI:42"]}]
    detail = anonymous.get(f"/v1/admin/api/objects/{node['id']}", headers=token).json()
    assert [d["prefix"] for d in detail["prefixDisagreements"]] == ["MGI"] and len(detail["collections"]) == 2


def _admin(monkeypatch):
    secret = "s" * 40
    monkeypatch.setattr(admin_gateway, "SECRET", secret)
    now = int(time.time())
    return {"Authorization": "Bearer " + jwt.encode(
        {"iss": admin_gateway.ISSUER, "aud": admin_gateway.AUDIENCE, "iat": now, "exp": now + 120,
         "jti": str(uuid.uuid4()), "sub": "admin@example.org", "purpose": "admin_read", "email": "admin@example.org",
         "email_verified": True}, secret, algorithm="HS256")}


# --- placing uncollected objects --------------------------------------------------------------------------------

def test_the_script_places_uncollected_objects_only_when_applied(collections, tmp_path, capsys):
    import sys

    sys.path.insert(0, str(ROOT / "scripts"))
    import collect_objects

    db = tmp_path / "scratch.db"
    shutil.copy(service_db.DB_PATH, db)
    good, bad = _prop("Uncollected.", "MGI:7"), _prop("Uncollected GEO.", "GEO:GSE1")
    con = service_db.connect(str(db))
    try:
        with con:
            for i, node in enumerate((good, bad)):
                con.execute("INSERT INTO dapper_objects (id, class_name, identity_profile, payload) VALUES (?, ?, ?, ?)",
                            (node["id"], "KnowledgeGap", cidn.PROFILE, json.dumps(node)))
                con.execute("INSERT INTO deposits (deposit_id, key_id, received_at, object_count) VALUES "
                            "(?, 'key_old', '2026-11-01 00:00:00', 1)", (f"dep_old{i}",))
                con.execute("INSERT INTO deposit_objects (deposit_id, object_id, status) VALUES (?, ?, 'created')",
                            (f"dep_old{i}", node["id"]))
    finally:
        con.close()

    assert collect_objects.main(["--db", str(db), "--collection", "pfx-a"]) == 0
    out = capsys.readouterr().out
    assert "dry run" in out and "would place 1 in pfx-a 1" in out and "GEO:GSE1" in out
    con = service_db.connect(str(db))
    try:
        assert not con.execute("SELECT 1 FROM release_objects WHERE object_id = ?", (good["id"],)).fetchone()
    finally:
        con.close()

    assert collect_objects.main(["--db", str(db), "--collection", "pfx-a", "--apply",
                                 "--prefix", "GEO=https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc="]) == 0
    assert "placed 2 in pfx-a 1" in capsys.readouterr().out
    con = service_db.connect(str(db))
    try:
        members = {r["object_id"]: r["deposit_id"] for r in con.execute(
            "SELECT object_id, deposit_id FROM release_objects WHERE collection_key = 'pfx-a' AND object_id IN (?, ?)",
            (good["id"], bad["id"]))}
        assert members == {good["id"]: "dep_old0", bad["id"]: "dep_old1"}   # each keeps its first deposit
        assert "GEO" in pfx.declared(con, "pfx-a")
    finally:
        con.close()
    assert collect_objects.main(["--db", str(db), "--collection", "pfx-a"]) == 0
    assert "0 uncollected object(s) found" in capsys.readouterr().out
    assert not _rows("SELECT 1 FROM collection_prefixes WHERE prefix = 'GEO' AND collection_key = 'pfx-a'")
