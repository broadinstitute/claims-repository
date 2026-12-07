"""A collection's docs pages: listed in collection.yaml, pushed with a login, served publicly
(service/collection_docs.py, docs/collection-docs.md)."""
from __future__ import annotations

import hashlib
import json
import shutil
import tempfile
from pathlib import Path

import pytest
import yaml
from fastapi.testclient import TestClient

from odore_cli import push
from service import collection_docs, device_login
from service import db as service_db
from service.app import app
from service.collections.manifest import ManifestError, doc_pages, load_collection

ROOT = Path(__file__).resolve().parent.parent
DEMO = ROOT / "tests" / "fixtures" / "collections" / "docs-demo"
PIGEAN = ROOT / "tests" / "fixtures" / "collections" / "pigean"
web = TestClient(app)


@pytest.fixture(scope="module", autouse=True)
def isolated_db():
    saved = service_db.DB_PATH
    service_db.DB_PATH = str(Path(tempfile.mkdtemp()) / "collection-docs.db")
    yield service_db.DB_PATH
    service_db.DB_PATH = saved


def _rows(sql, params=()):
    con = service_db.connect()
    try:
        return [dict(r) for r in con.execute(sql, params).fetchall()]
    finally:
        con.close()


def login(email: str) -> dict:
    con = service_db.connect()
    try:
        started = device_login.start(con, "odore-cli/1", "test-runner", "34.1.2.3")
        con.commit()
        with con:
            assert device_login.decide(con, device_login.normalize_user_code(started["user_code"]), email, True)
        return device_login.exchange(con, started["device_code"])
    finally:
        con.close()


def bearer(token):
    return {"Authorization": f"Bearer {token['access_token']}"}


@pytest.fixture(scope="module")
def owner():
    return login("docs-owner@example.org")


@pytest.fixture(scope="module")
def registered(owner):
    col = load_collection(DEMO)
    r = web.post("/v1/publish/objects/docs-demo:register", headers=bearer(owner),
                 json={"files": push.collection_files(col), "prefix": "tests/fixtures/collections/docs-demo"})
    assert r.status_code == 201, r.text
    return col


def put(token, pages, collection="docs-demo", **extra):
    return web.put(f"/v1/publish/{collection}/docs", json={"pages": pages, **extra}, headers=bearer(token))


# --- the manifest -----------------------------------------------------------------------------------------------

def test_docs_are_listed_in_the_manifest_and_change_no_claim_id(tmp_path):
    col = load_collection(DEMO)
    pages = doc_pages(col)
    assert [(p["page"], p["title"]) for p in pages] == [("guide", "Docs demo guide"),
                                                        ("agents", "Using the docs demo from an AI agent")]
    assert pages[0]["markdown"] == (DEMO / "docs" / "guide.md").read_text()
    # A file collection with docs: the same minting section, so the same claim ids. The docs files are not part of
    # what a push sends.
    copy = tmp_path / "pigean"
    shutil.copytree(PIGEAN, copy)
    manifest = yaml.safe_load((copy / "collection.yaml").read_text())
    before = load_collection(copy)
    manifest.pop("docs", None)
    (copy / "collection.yaml").write_text(yaml.safe_dump(manifest, sort_keys=False))
    without = load_collection(copy)
    manifest["docs"] = [{"page": "guide", "title": "Guide", "path": "docs/guide.md"}]
    (copy / "docs").mkdir(exist_ok=True)
    (copy / "docs" / "guide.md").write_text("# Guide\n")
    (copy / "collection.yaml").write_text(yaml.safe_dump(manifest, sort_keys=False))
    with_docs = load_collection(copy)
    assert with_docs.minting_digest() == without.minting_digest() == before.minting_digest()
    assert "docs" not in with_docs.minting_section()
    assert not any(rel.startswith("docs/") for rel in push.collection_files(with_docs))


def test_bad_docs_entries_are_refused(tmp_path):
    copy = tmp_path / "demo"
    shutil.copytree(DEMO, copy)
    manifest = yaml.safe_load((copy / "collection.yaml").read_text())

    def write(docs):
        (copy / "collection.yaml").write_text(yaml.safe_dump({**manifest, "docs": docs}, sort_keys=False))

    write([{"page": "guide", "title": "A", "path": "docs/guide.md"}, {"page": "guide", "title": "B", "path": "docs/agents.md"}])
    with pytest.raises(ManifestError, match="listed twice"):
        load_collection(copy)
    write([{"page": "Guide Page", "title": "A", "path": "docs/guide.md"}])
    with pytest.raises(ManifestError):
        load_collection(copy)
    write([{"page": "guide", "title": "A", "path": "docs/guide.md", "extra": 1}])
    with pytest.raises(ManifestError):
        load_collection(copy)
    write([{"page": "outside", "title": "A", "path": "../outside.md"}])
    (tmp_path / "outside.md").write_text("# no\n")
    with pytest.raises(ManifestError, match="outside the collection directory"):
        doc_pages(load_collection(copy))
    write([{"page": "missing", "title": "A", "path": "docs/missing.md"}])
    with pytest.raises(ManifestError, match="missing file"):
        doc_pages(load_collection(copy))
    (copy / "docs" / "big.md").write_text("x" * (collection_docs.MAX_PAGE_BYTES + 1))
    write([{"page": "big", "title": "A", "path": "docs/big.md"}])
    with pytest.raises(ManifestError, match="at most"):
        doc_pages(load_collection(copy))


# --- pushing and serving -------------------------------------------------------------------------------------

def test_a_member_pushes_the_docs_and_anyone_reads_them(registered, owner):
    pages = doc_pages(registered)
    r = put(owner, pages)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["collection"] == "docs-demo"
    assert [(p["page"], p["title"], p["changed"]) for p in body["pages"]] == [
        ("guide", "Docs demo guide", True), ("agents", "Using the docs demo from an AI agent", True)]
    guide_file = body["pages"][0]["file_id"]
    assert guide_file.startswith("dapper:File.")
    # The page is a content-addressed DAPPER File whose sha256 is the markdown's.
    stored = web.get(f"/v1/objects/{guide_file}").json()
    assert stored["sha256"] == hashlib.sha256(pages[0]["markdown"].encode()).hexdigest()
    assert stored["mime_type"] == "text/markdown" and stored["filename"] == "guide.md"

    listed = web.get("/v1/collections/docs-demo/docs")
    assert listed.status_code == 200
    assert [(p["page"], p["title"]) for p in listed.json()["pages"]] == [
        ("guide", "Docs demo guide"), ("agents", "Using the docs demo from an AI agent")]
    assert set(listed.json()["pages"][0]) == {"page", "title", "updated_at"}
    one = web.get("/v1/collections/docs-demo/docs/agents").json()
    assert one["markdown"] == pages[1]["markdown"] and one["collection"] == "docs-demo" and one["page"] == "agents"
    assert set(one) == {"collection", "page", "title", "markdown", "file_id", "updated_at"}
    assert "{{api}}" in one["markdown"]  # placeholders are the site's to replace
    # Public routes never show who pushed.
    assert "docs-owner" not in listed.text + web.get("/v1/collections/docs-demo/docs/guide").text
    assert web.get("/v1/collections/docs-demo/docs/nope").status_code == 404
    assert web.get("/v1/collections/no-such-collection/docs").status_code == 404

    # The same pages again: nothing changed.
    again = put(owner, pages).json()
    assert [p["changed"] for p in again["pages"]] == [False, False]
    assert [p["file_id"] for p in again["pages"]][0] == guide_file
    # Reordered, one retitled, one removed: the set is replaced and the history kept.
    retitled = [{**pages[1], "title": "Agents"}]
    third = put(owner, retitled).json()
    assert third["pages"] == [{"page": "agents", "title": "Agents", "file_id": third["pages"][0]["file_id"],
                               "changed": True}]
    assert [p["page"] for p in web.get("/v1/collections/docs-demo/docs").json()["pages"]] == ["agents"]
    history = _rows("SELECT page, change_kind, changed_by FROM collection_doc_history WHERE collection_key = "
                    "'docs-demo' ORDER BY id")
    assert [(h["page"], h["change_kind"]) for h in history] == [
        ("guide", "added"), ("agents", "added"), ("agents", "changed"), ("guide", "removed")]
    assert {h["changed_by"] for h in history} == {"docs-owner@example.org"}
    # Back to the manifest's pages.
    assert [p["changed"] for p in put(owner, pages).json()["pages"]] == [True, True]


def test_who_may_push_docs(registered, owner):
    pages = doc_pages(registered)
    stranger = login("docs-stranger@example.org")
    refused = put(stranger, pages)
    assert refused.status_code == 403 and "docs-owner" in refused.json()["detail"]
    assert web.put("/v1/publish/docs-demo/docs", json={"pages": pages}).status_code == 401
    # Docs do not create a collection.
    missing = put(owner, pages, collection="not-yet-published")
    assert missing.status_code == 404 and "publish or register it first" in missing.json()["detail"]
    # The organization named must be the collection's.
    assert put(owner, pages, organization="someone-else").status_code == 409


def test_docs_pushes_are_bounded(registered, owner):
    page = {"page": "p", "title": "T", "markdown": "# x"}
    too_many = [{**page, "page": f"p{i}"} for i in range(collection_docs.MAX_PAGES + 1)]
    assert put(owner, too_many).status_code == 400
    big = put(owner, [{**page, "markdown": "x" * (collection_docs.MAX_PAGE_BYTES + 1)}])
    assert big.status_code == 400 and "at most" in big.json()["detail"]
    assert put(owner, [{**page, "page": "Bad_Page"}]).status_code == 400
    assert put(owner, [page, page]).status_code == 400
    assert put(owner, [{**page, "title": ""}]).status_code == 400
    assert put(owner, [{**page, "html": "<b>"}]).status_code == 400
    assert web.put("/v1/publish/docs-demo/docs", headers=bearer(owner),
                   json={"pages": [page], "release": "1"}).status_code == 400
    assert put(owner, "not a list").status_code == 400
    # Nothing above changed the pages.
    assert [p["page"] for p in web.get("/v1/collections/docs-demo/docs").json()["pages"]] == ["guide", "agents"]


def test_an_unreleased_collection_has_docs_too(owner):
    """A collection with no closed release (open-only, or just registered) serves its pages: an empty list until
    some are pushed."""
    col = load_collection(DEMO)
    files = push.collection_files(col)
    files["collection.yaml"] = files["collection.yaml"].replace("collection: docs-demo", "collection: docs-empty")
    assert web.post("/v1/publish/objects/docs-empty:register", headers=bearer(owner),
                    json={"files": files, "prefix": ""}).status_code == 201
    assert web.get("/v1/collections/docs-empty/docs").json() == {"collection": "docs-empty", "pages": []}
    assert put(owner, [{"page": "only", "title": "Only", "markdown": "# Only\n"}], collection="docs-empty").status_code \
        == 200
    assert json.loads(web.get("/v1/collections/docs-empty/docs").text)["pages"][0]["page"] == "only"
