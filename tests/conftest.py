"""Every test session runs against a throwaway SQLite database.

service.db reads CLAIMS_DB once, when it is first imported. Point it at a
temp file before ANY test module imports the service, whatever order pytest
collects them in, and refuse to run against the repository's local
claims.db: a test that loads fixtures or deposits bundles must never write
into a developer's database.
"""
import os
import tempfile
from pathlib import Path

os.environ["CLAIMS_DB"] = os.path.join(tempfile.mkdtemp(prefix="claims-tests-"), "test-claims.db")
os.environ.pop("CLAIMS_MYSQL_HOST", None)

REAL_DB = (Path(__file__).resolve().parent.parent / "claims.db").resolve()


def pytest_sessionstart(session):
    from service import db

    assert Path(db.DB_PATH).resolve() != REAL_DB, "tests must not run against the local claims.db"


import hashlib  # noqa: E402
import secrets  # noqa: E402

import pytest  # noqa: E402

# One deposit key for the whole session. Tests swap service.db.DB_PATH to fresh databases, so the key is
# seeded into every SQLite database the suite connects to, the way an operator would have issued it there.
TEST_DEPOSITOR = {"key_id": "key_" + secrets.token_hex(8), "name": "test-suite depositor",
                  "key": "clm_" + secrets.token_urlsafe(32)}


def _seed_test_key(con):
    if con.execute("SELECT 1 FROM api_keys WHERE key_id = ?", (TEST_DEPOSITOR["key_id"],)).fetchone() is None:
        con.execute(
            "INSERT INTO api_keys (key_id, name, key_sha256, created_at, created_by) VALUES (?, ?, ?, datetime('now'), 'tests')",
            (TEST_DEPOSITOR["key_id"], TEST_DEPOSITOR["name"], hashlib.sha256(TEST_DEPOSITOR["key"].encode()).hexdigest()),
        )
        con.commit()


# Every deposit names a collection (docs/prefixes.md). Like the DAPPER version, a test client's deposit that names
# none goes into this object collection, registered with an open release in whichever database the test uses,
# granted to the key the request sends, and declaring the prefixes the suite's documents use.
TEST_COLLECTION = "test-deposits"
# Collections the harness registers on demand: the default, and the one the published deposit example names.
HARNESS_COLLECTIONS = (TEST_COLLECTION, "examples")
TEST_RELEASE = "open"
TEST_PREFIXES = {
    "HGNC.SYMBOL": "https://identifiers.org/hgnc.symbol:",
    "HGNC": "https://identifiers.org/hgnc:",
    "NCBIGene": "https://identifiers.org/ncbigene:",
    "ENSEMBL": "https://identifiers.org/ensembl:",
    "MONDO": "http://purl.obolibrary.org/obo/MONDO_",
    "HP": "http://purl.obolibrary.org/obo/HP_",
    "EFO": "http://www.ebi.ac.uk/efo/EFO_",
    "GO": "http://purl.obolibrary.org/obo/GO_",
    "UBERON": "http://purl.obolibrary.org/obo/UBERON_",
    "CHEBI": "http://purl.obolibrary.org/obo/CHEBI_",
    "MGI": "http://www.informatics.jax.org/accession/MGI:",
    "PMID": "https://pubmed.ncbi.nlm.nih.gov/",
    "biolink": "https://w3id.org/biolink/vocab/",
    "RO": "http://purl.obolibrary.org/obo/RO_",
    "KPN.TRAIT": "https://broadinstitute.github.io/kpn-data-models/kpn.trait/",
    "PIGEAN": "https://broadinstitute.github.io/pigean/",
    "prov": "http://www.w3.org/ns/prov#",
    "orcid": "https://orcid.org/",
    "doi": "https://doi.org/",
    "obo": "http://purl.obolibrary.org/obo/",
}


def seed_test_collection(con, api_key: str | None = None, key: str = TEST_COLLECTION) -> None:
    """A harness collection in this database, open, granted to the key sent (if any), with its prefixes."""
    import json as _json
    from service import prefixes as pfx

    record = {"kind": "objects", "templates": [], "queries": {}, "manifest_file_id": None, "vocabulary_file_ids": [],
              "mappings": {}, "vocabulary": {},
              "manifest": {"collection": key, "kind": "objects", "title": f"Test deposits ({key})",
                           "methods": ["deposit"], "dapper_profile": "DAPPER-ID-1", "object_kinds": {}, "queries": []}}
    with con:
        if con.execute("SELECT 1 FROM object_collections WHERE collection_key = ?", (key,)).fetchone() is None:
            con.execute("INSERT INTO object_collections (collection_key, definition) VALUES (?, ?)",
                        (key, _json.dumps(record)))
            con.execute(f"{con.dialect.insert_or_ignore} object_releases (collection_key, version, state, definition, "
                        "opened_at, opened_by) VALUES (?, ?, 'open', ?, datetime('now'), ?)",
                        (key, TEST_RELEASE, _json.dumps(record), TEST_DEPOSITOR["key_id"]))
            pfx.declare(con, key, TEST_PREFIXES, by="tests", source="manifest")
        if api_key:
            row = con.execute("SELECT key_id FROM api_keys WHERE key_sha256 = ?",
                              (hashlib.sha256(api_key.encode()).hexdigest(),)).fetchone()
            if row is not None:
                con.execute(f"{con.dialect.insert_or_ignore} api_key_grants (key_id, collection_key, granted_at, "
                            "granted_by) VALUES (?, ?, datetime('now'), 'tests')", (row["key_id"], key))


def _name_the_dapper_version():
    """Deposits name the DAPPER version they were written for (`dapper_version`) and their collection. Like the
    key, every test client's `post` adds the vendored version, and the test collection (TEST_COLLECTION), to a
    deposit body that names none, so existing deposit calls keep working. Tests of the refusals send their body
    with `client.request("POST", ...)`, which this leaves alone."""
    from starlette.testclient import TestClient

    from service.collections.identity import DAPPER_VERSION

    if getattr(TestClient.post, "_names_version", False):
        return
    post = TestClient.post

    def posting(self, url, *args, json=None, **kwargs):
        if str(url).endswith("/v1/deposits") and isinstance(json, dict) and "dapper_version" not in json:
            json = {**json, "dapper_version": DAPPER_VERSION}
        if str(url).endswith("/v1/deposits") and isinstance(json, dict) and json.get("collection", TEST_COLLECTION) \
                in HARNESS_COLLECTIONS:
            from service import db

            json = {**json, "collection": json.get("collection", TEST_COLLECTION)}
            headers = {**dict(self.headers), **dict(kwargs.get("headers") or {})}
            con = db.connect()
            try:
                seed_test_collection(con, headers.get("x-api-key") or headers.get("X-API-Key"), json["collection"])
            finally:
                con.close()
        return post(self, url, *args, json=json, **kwargs)

    posting._names_version = True
    TestClient.post = posting


@pytest.fixture(scope="session")
def depositor():
    """The session's deposit key: {key_id, name, key}."""
    return dict(TEST_DEPOSITOR)


@pytest.fixture(scope="session", autouse=True)
def _deposits_are_keyed(request):
    """Deposits need a key. Every test module's shared `client` sends the session key by default, so existing
    deposit calls keep working; a test of the unauthenticated path builds its own TestClient."""
    from service import db

    real_connect = db.connect

    def connect(path=None):
        con = real_connect(path)
        if con.dialect.sqlite:
            _seed_test_key(con)
        return con

    db.connect = connect
    _name_the_dapper_version()
    seen = set()
    for item in request.session.items:
        client = getattr(item.module, "client", None)
        if client is not None and id(client) not in seen:
            seen.add(id(client))
            client.headers["X-API-Key"] = TEST_DEPOSITOR["key"]
    yield
    db.connect = real_connect
