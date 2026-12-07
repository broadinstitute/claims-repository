"""Users, organizations, the account API, and who may publish to a collection (service/orgs.py,
service/account.py, docs/organizations.md)."""
from __future__ import annotations

import os
import tempfile
import time
import uuid
from pathlib import Path

import jwt
import pytest
from fastapi.testclient import TestClient

from odore_cli import push
from service import admin_gateway, device_login, orgs
from service import db as service_db
from service.app import app
from service.collections import identity as cidn
from service.collections import objects
from service.collections.manifest import load_collection

ROOT = Path(__file__).resolve().parent.parent
CATALOG = ROOT / "tests" / "fixtures" / "collections" / "catalog-test"
PIGEAN = ROOT / "tests" / "fixtures" / "collections" / "pigean"
SECRET = "organizations-test-secret-at-least-32-chars"
web = TestClient(app)


@pytest.fixture(scope="module", autouse=True)
def isolated_db():
    saved = service_db.DB_PATH, os.environ.get("CLAIMS_ADMIN_EMAILS"), os.environ.get("CLAIMS_INDEX_ALLOW_FILE")
    service_db.DB_PATH = str(Path(tempfile.mkdtemp()) / "organizations.db")
    os.environ.pop("CLAIMS_ADMIN_EMAILS", None)
    os.environ["CLAIMS_INDEX_ALLOW_FILE"] = "1"
    yield service_db.DB_PATH
    service_db.DB_PATH = saved[0]
    for name, value in (("CLAIMS_ADMIN_EMAILS", saved[1]), ("CLAIMS_INDEX_ALLOW_FILE", saved[2])):
        if value is None:
            os.environ.pop(name, None)
        else:
            os.environ[name] = value


@pytest.fixture(autouse=True)
def _gateway(monkeypatch):
    monkeypatch.setattr(admin_gateway, "SECRET", SECRET)
    monkeypatch.delenv("CLAIMS_ADMIN_EMAILS", raising=False)
    monkeypatch.delenv("ADMIN_EMAILS", raising=False)


def assertion(purpose: str, sub: str, *, verified=True, name: str | None = None, **extra) -> dict:
    now = int(time.time())
    claims = {"iss": admin_gateway.ISSUER, "aud": admin_gateway.AUDIENCE, "iat": now, "exp": now + 120,
              "jti": str(uuid.uuid4()), "sub": sub, "purpose": purpose, "email_verified": verified, **extra}
    if name:
        claims["name"] = name
    return {"Authorization": "Bearer " + jwt.encode(claims, SECRET, algorithm="HS256")}


def read(sub, **kw):
    return assertion("user_read", sub, **kw)


def write(sub, **kw):
    return assertion("user_write", sub, **kw)


def _con():
    return service_db.connect()


def _rows(sql, params=()):
    con = _con()
    try:
        return [dict(r) for r in con.execute(sql, params).fetchall()]
    finally:
        con.close()


def login(email: str) -> dict:
    """A publisher token for `email`, issued the way `odore login` gets one (no user row is made here)."""
    con = _con()
    try:
        started = device_login.start(con, "odore-cli/1", "test-runner", "34.1.2.3")
        con.commit()
        with con:
            assert device_login.decide(con, device_login.normalize_user_code(started["user_code"]), email, True)
        return device_login.exchange(con, started["device_code"])
    finally:
        con.close()


def bearer(token: dict) -> dict:
    return {"Authorization": f"Bearer {token['access_token']}"}


def _files(root: Path) -> dict:
    return push.collection_files(load_collection(root))


def _object_manifest(key: str) -> dict:
    files = _files(CATALOG)
    files["collection.yaml"] = files["collection.yaml"].replace("collection: catalog-test", f"collection: {key}")
    return files


def register(token, key, org=None):
    body = {"files": _object_manifest(key), "prefix": f"collections/{key}"}
    if org:
        body["organization"] = org
    return web.post(f"/v1/publish/objects/{key}:register", json=body, headers=bearer(token))


# --- the account API ------------------------------------------------------------------------------------------

def test_me_makes_the_user_and_a_personal_organization_on_first_sight():
    r = web.get("/v1/account/me", headers=read("Ada.Lovelace@Example.org", name="Ada Lovelace"))
    assert r.status_code == 200, r.text
    assert r.headers["cache-control"] == "no-store"
    me = r.json()
    assert me == {"email": "ada.lovelace@example.org", "name": "Ada Lovelace", "personal_org": "ada-lovelace",
                  "is_admin": False, "organizations": [{"key": "ada-lovelace", "name": "Ada Lovelace",
                                                       "kind": "personal", "role": "owner"}]}
    # The same user again, in other case: the same row and organization.
    again = web.get("/v1/account/me", headers=read("ADA.LOVELACE@example.org")).json()
    assert again["personal_org"] == "ada-lovelace" and again["name"] == "Ada Lovelace"
    assert _rows("SELECT COUNT(*) AS n FROM users WHERE email = 'ada.lovelace@example.org'") == [{"n": 1}]
    # Someone else whose local part makes the same slug gets the next free key.
    other = web.get("/v1/account/me", headers=read("ada_lovelace@elsewhere.org")).json()
    assert other["personal_org"] == "ada-lovelace-2"
    # Without a known name, the personal organization is named by its key, never by the email.
    assert other["organizations"][0]["name"] == "ada-lovelace-2"


def test_is_admin_comes_from_the_api_admin_list(monkeypatch):
    monkeypatch.setenv("CLAIMS_ADMIN_EMAILS", "Boss@Example.org, other@example.org")
    assert web.get("/v1/account/me", headers=read("boss@example.org")).json()["is_admin"] is True
    assert web.get("/v1/account/me", headers=read("nobody@example.org")).json()["is_admin"] is False


def test_account_assertions_need_a_verified_email_and_their_own_purpose():
    assert web.get("/v1/account/me").status_code == 401
    assert web.get("/v1/account/me", headers=read("x@example.org", verified=False)).status_code == 403
    assert web.get("/v1/account/me", headers=read("x@example.org", email="y@example.org")).status_code == 403
    # A write assertion does not read, a read assertion does not write.
    assert web.get("/v1/account/me", headers=write("x@example.org")).status_code == 403
    assert web.post("/v1/account/organizations", json={"key": "nope", "name": "Nope"},
                    headers=read("x@example.org")).status_code == 403
    # The admin purposes are not accepted here, and the account purposes open no admin route.
    assert web.get("/v1/account/me", headers=assertion("admin_read", "x@example.org",
                                                          email="x@example.org")).status_code == 403
    assert web.get("/v1/admin/api/overview", headers=read("x@example.org")).status_code == 403
    assert web.get("/v1/admin/api/tokens", headers=write("x@example.org")).status_code == 403


def test_a_team_organization_its_members_and_roles():
    owner, member = "owner@example.org", "Member@Example.org"
    r = web.post("/v1/account/organizations", json={"key": "lab", "name": "The Lab"}, headers=write(owner))
    assert r.status_code == 201 and r.json() == {"key": "lab", "name": "The Lab", "kind": "team", "role": "owner"}
    assert web.post("/v1/account/organizations", json={"key": "lab", "name": "Again"},
                    headers=write("someone@example.org")).status_code == 409
    assert web.post("/v1/account/organizations", json={"key": "Bad Key", "name": "x"},
                    headers=write(owner)).status_code == 400
    # A member may be added before they have ever signed in; the email is stored lower case.
    added = web.post("/v1/account/organizations/lab/members", json={"email": member, "role": "member"},
                     headers=write(owner))
    assert added.status_code == 200 and added.json() == {"email": "member@example.org", "role": "member", "added": True}
    assert web.post("/v1/account/organizations/lab/members", json={"email": member, "role": "owner"},
                    headers=write(owner)).json() == {"email": "member@example.org", "role": "member", "added": False}
    seen = web.get("/v1/account/organizations/lab", headers=read(owner)).json()
    assert seen["key"] == "lab" and seen["kind"] == "team" and seen["role"] == "owner" and seen["collections"] == []
    assert [(m["email"], m["role"], m["signed_in"]) for m in seen["members"]] == [
        ("owner@example.org", "owner", True), ("member@example.org", "member", False)]
    assert set(seen["members"][0]) == {"email", "name", "role", "added_at", "signed_in"}
    # The member signs in: now signed in, and lab is among their organizations.
    me = web.get("/v1/account/me", headers=read(member)).json()
    assert {"key": "lab", "name": "The Lab", "kind": "team", "role": "member"} in me["organizations"]
    assert web.get("/v1/account/organizations/lab", headers=read(owner)).json()["members"][1]["signed_in"] is True
    # Members see the organization; others do not; an unknown one is 404.
    assert web.get("/v1/account/organizations/lab", headers=read(member)).json()["role"] == "member"
    assert web.get("/v1/account/organizations/lab", headers=read("stranger@example.org")).status_code == 403
    assert web.get("/v1/account/organizations/no-such-org", headers=read(owner)).status_code == 404
    # Only owners change members.
    assert web.post("/v1/account/organizations/lab/members", json={"email": "x@example.org", "role": "member"},
                    headers=write(member)).status_code == 403
    assert web.post("/v1/account/organizations/lab/members", json={"email": "not-an-email", "role": "member"},
                    headers=write(owner)).status_code == 400
    assert web.post("/v1/account/organizations/lab/members", json={"email": "x@example.org", "role": "boss"},
                    headers=write(owner)).status_code == 400
    # The last owner can be neither demoted nor removed; once there is another owner, they can.
    url = "/v1/account/organizations/lab/members/owner@example.org"
    assert web.post(f"{url}/role", json={"role": "member"}, headers=write(owner)).status_code == 409
    assert web.post(f"{url}/remove", headers=write(owner)).status_code == 409
    promoted = web.post("/v1/account/organizations/lab/members/MEMBER@example.org/role", json={"role": "owner"},
                        headers=write(owner))
    assert promoted.status_code == 200 and promoted.json() == {"email": "member@example.org", "role": "owner"}
    assert web.post(f"{url}/role", json={"role": "member"}, headers=write(owner)).json()["role"] == "member"
    removed = web.post(f"{url}/remove", headers=write(member))
    assert removed.status_code == 200 and removed.json() == {"email": "owner@example.org", "removed": True}
    assert web.get("/v1/account/organizations/lab", headers=read(owner)).status_code == 403
    events = {r["event"] for r in _rows("SELECT event FROM admin_auth_events WHERE detail LIKE 'lab%'")}
    assert {"organization_created", "organization_member_added", "organization_role_changed",
            "organization_member_removed"} <= events


def test_no_one_can_be_added_to_a_personal_organization():
    me = web.get("/v1/account/me", headers=read("solo@example.org")).json()
    url = f"/v1/account/organizations/{me['personal_org']}"
    assert web.post(f"{url}/members", json={"email": "friend@example.org", "role": "member"},
                    headers=write("solo@example.org")).status_code == 409
    assert web.post(f"{url}/members/solo@example.org/remove", headers=write("solo@example.org")).status_code == 409


# --- CLI sign-in for anyone -----------------------------------------------------------------------------------

def test_any_verified_user_approves_their_own_cli_sign_in():
    started = web.post("/v1/auth/device", json={"client": "odore-cli/test", "host": "laptop"}).json()
    assert started["verification_uri"] == device_login.VERIFICATION_URL
    assert started["verification_uri_complete"].endswith("?code=" + started["user_code"])
    code = started["user_code"]
    device = assertion("device_approve", "Grace@Example.org")
    seen = web.get(f"/v1/account/device/{code}", headers=device)
    assert seen.status_code == 200 and seen.json()["host"] == "laptop"
    # Another purpose does not approve.
    assert web.post(f"/v1/account/device/{code}/approve", headers=write("grace@example.org")).status_code == 403
    approved = web.post(f"/v1/account/device/{code}/approve", headers=device)
    assert approved.status_code == 200 and approved.json()["status"] == "approved"
    assert web.post(f"/v1/account/device/{code}/approve", headers=device).status_code == 404
    token = web.post("/v1/auth/device/token", json={"device_code": started["device_code"]}).json()
    assert token["email"] == "grace@example.org"
    # Approving made the user, with a personal organization; whoami lists it.
    who = web.get("/v1/auth/whoami", headers=bearer(token)).json()
    assert who["email"] == "grace@example.org"
    assert who["organizations"] == [{"key": "grace", "name": "grace", "kind": "personal", "role": "owner"}]
    assert who["token"]["expires_at"] == token["expires_at"]


def test_a_sign_in_is_denied_from_the_account_routes_and_admin_routes_keep_working():
    started = web.post("/v1/auth/device", json={"client": "odore-cli/test", "host": "server"}).json()
    denied = web.post(f"/v1/account/device/{started['user_code']}/deny",
                      headers=assertion("device_approve", "grace@example.org"))
    assert denied.status_code == 200 and denied.json()["status"] == "denied"
    started = web.post("/v1/auth/device", json={"client": "odore-cli/test", "host": "server"}).json()
    admin = assertion("device_approve", "admin@example.org", email="admin@example.org")
    assert web.post(f"/v1/admin/api/device/{started['user_code']}/approve", headers=admin).json()["status"] == \
        "approved"
    assert _rows("SELECT personal_org FROM users WHERE email = 'admin@example.org'") == [{"personal_org": "admin"}]


# --- who may publish ------------------------------------------------------------------------------------------

def test_a_new_collection_is_created_in_the_publishers_personal_organization():
    alice = login("alice@example.org")
    r = register(alice, "alice-catalog")
    assert r.status_code == 201, r.text
    assert r.json()["organization"] == "alice"
    assert _rows("SELECT organization FROM collections WHERE collection_key = 'alice-catalog'") == [{"organization": "alice"}]
    # Alice keeps publishing to it; Bob, not a member of her personal organization, may not.
    assert register(alice, "alice-catalog").json()["status"] == "unchanged"
    bob = login("bob@example.org")
    refused = register(bob, "alice-catalog")
    assert refused.status_code == 403
    assert "organization alice" in refused.json()["detail"] and "Ask an owner of alice" in refused.json()["detail"]
    # Naming another organization for an existing collection is refused rather than ignored.
    assert register(alice, "alice-catalog", org="lab").status_code == 409


def test_a_new_collection_is_created_in_the_organization_named_and_its_members_publish():
    carol, dave = login("carol@example.org"), login("dave@example.org")
    web.post("/v1/account/organizations", json={"key": "carol-lab", "name": "Carol's lab"},
             headers=write("carol@example.org"))
    # Not a member of carol-lab: Dave may not create a collection in it, nor in an organization that does not exist.
    assert register(dave, "lab-catalog", org="carol-lab").status_code == 403
    assert register(dave, "lab-catalog", org="no-such-org").status_code == 403
    assert register(dave, "lab-catalog", org="Not A Key").status_code == 400
    created = register(carol, "lab-catalog", org="carol-lab")
    assert created.status_code == 201 and created.json()["organization"] == "carol-lab"
    # Dave cannot open a release, deposit into it, or close it until he is added.
    opened = web.post("/v1/collections/lab-catalog/releases", json={"version": "1"}, headers=bearer(dave))
    assert opened.status_code == 403 and "carol-lab" in opened.json()["detail"]
    web.post("/v1/account/organizations/carol-lab/members", json={"email": "dave@example.org", "role": "member"},
             headers=write("carol@example.org"))
    assert register(dave, "lab-catalog").json()["status"] == "unchanged"
    assert web.post("/v1/collections/lab-catalog/releases", json={"version": "1"},
                    headers=bearer(dave)).status_code == 201
    gap = cidn.mint("Mechanism", {"name": "Org mechanism", "description": "Deposited by a member."})
    part = web.post("/v1/deposits", json={"objects": [gap], "collection": "lab-catalog", "release": "1"},
                    headers=bearer(dave))
    assert part.status_code == 200, part.text
    # Removed again: his deposits and the close are refused.
    web.post("/v1/account/organizations/carol-lab/members/dave@example.org/remove", headers=write("carol@example.org"))
    assert web.post("/v1/deposits", json={"objects": [gap], "collection": "lab-catalog", "release": "1"},
                    headers=bearer(dave)).status_code == 403
    assert web.post("/v1/collections/lab-catalog/releases/1:close", headers=bearer(dave)).status_code == 403
    closed = web.post("/v1/collections/lab-catalog/releases/1:close", headers=bearer(carol))
    assert closed.status_code == 200, closed.text
    # The organization's page lists the collection.
    org = web.get("/v1/account/organizations/carol-lab", headers=read("carol@example.org")).json()
    assert org["collections"] == [{"key": "lab-catalog", "title": "Test catalog of knowledge gaps and gene sets",
                                   "kind": "objects"}]


def test_a_legacy_collection_is_for_the_api_admins_only(monkeypatch):
    con = _con()
    try:
        objects.register(con, load_collection(CATALOG))  # on the database: no organization
    finally:
        con.close()
    erin = login("erin@example.org")
    refused = register(erin, "catalog-test")
    assert refused.status_code == 403 and "belongs to no organization" in refused.json()["detail"]
    opened = web.post("/v1/collections/catalog-test/releases", json={"version": "legacy-1"}, headers=bearer(erin))
    assert opened.status_code == 403
    # Naming an organization does not move a legacy collection.
    monkeypatch.setenv("CLAIMS_ADMIN_EMAILS", "erin@example.org")
    assert register(erin, "catalog-test", org="erin").status_code == 409
    assert register(erin, "catalog-test").json()["status"] == "unchanged"
    assert web.post("/v1/collections/catalog-test/releases", json={"version": "legacy-1"},
                    headers=bearer(erin)).status_code == 201
    # Unset, the admin list is empty: no one.
    monkeypatch.delenv("CLAIMS_ADMIN_EMAILS")
    assert register(erin, "catalog-test").status_code == 403


def test_deposit_keys_are_unchanged_by_organizations(depositor):
    keyed = TestClient(app, headers={"X-API-Key": depositor["key"]})
    # lab-catalog belongs to carol-lab; the key is no member of anything. Without a grant it is refused...
    refused = keyed.post("/v1/collections/lab-catalog/releases", json={"version": "key-1"})
    assert refused.status_code == 403 and "grant it in the admin console" in refused.json()["detail"]
    con = _con()
    try:
        with con:
            from service import api_keys

            api_keys.grant(con, depositor["key_id"], "lab-catalog", "tests")
    finally:
        con.close()
    # ...and with one, it opens, deposits and closes as before.
    assert keyed.post("/v1/collections/lab-catalog/releases", json={"version": "key-1"}).status_code == 201
    mech = cidn.mint("Mechanism", {"name": "Key mechanism", "description": "Deposited with a key."})
    assert keyed.post("/v1/deposits", json={"objects": [mech], "collection": "lab-catalog",
                                            "release": "key-1"}).status_code == 200
    assert keyed.post("/v1/collections/lab-catalog/releases/key-1:close").status_code == 200


def _begin(token, key="pigean", org=None):
    files = _files(PIGEAN)
    body = {"files": files, "prefix": "tests/fixtures/collections/pigean",
            "index_location": "file://" + str(Path(tempfile.mkdtemp()) / "index")}
    if org:
        body["organization"] = org
    return web.post(f"/v1/publish/{key}/1.0:begin", json=body, headers=bearer(token))


def test_a_file_collection_push_is_created_in_its_organization_at_begin():
    frank, gina = login("frank@example.org"), login("gina@example.org")
    begun = _begin(frank)
    assert begun.status_code == 200, begun.text
    assert begun.json()["organization"] == "frank"
    row = _rows("SELECT organization, current_release_id FROM collections WHERE collection_key = 'pigean'")
    assert row == [{"organization": "frank", "current_release_id": None}]
    # Not yet released: not in the public list, but in Frank's collections as empty.
    assert "pigean" not in [c["id"] for c in web.get("/v1/collections").json()["collections"]]
    mine = web.get("/v1/account/collections", headers=read("frank@example.org")).json()["collections"]
    assert [(c["key"], c["kind"], c["state"], c["organization"]) for c in mine] == [
        ("pigean", "files", "empty", {"key": "frank", "name": "frank"})]
    # Gina, not in frank, is refused at every step of the push, before anything is read.
    bundle = begun.json()["bundle"]
    assert _begin(gina).status_code == 403
    assert web.post("/v1/publish/pigean/1.0:check", json={"datasets": []}, headers=bearer(gina)).status_code == 403
    dataset = "dapper:Dataset." + "A" * 32
    assert web.put(f"/v1/publish/pigean/1.0/datasets/{dataset}", json={"bundle": bundle},
                   headers=bearer(gina)).status_code == 403
    assert web.post("/v1/publish/pigean/1.0:finish", json={"bundle": bundle}, headers=bearer(gina)).status_code == 403
    assert web.post("/v1/publish/pigean/1.0:check", json={"datasets": []}, headers=bearer(frank)).status_code == 200


def test_my_collections_lists_my_organizations_and_legacy_ones_i_released(monkeypatch):
    monkeypatch.setenv("CLAIMS_ADMIN_EMAILS", "erin@example.org")
    mine = web.get("/v1/account/collections", headers=read("erin@example.org")).json()["collections"]
    # Erin opened a release of the legacy catalog-test; it is still open, and listed with no organization.
    entry = next(c for c in mine if c["key"] == "catalog-test")
    assert entry["organization"] is None and entry["state"] == "open" and entry["current_release"] is None
    assert set(entry) == {"key", "title", "kind", "organization", "current_release", "state", "last_activity_at"}
    carol = web.get("/v1/account/collections", headers=read("carol@example.org")).json()["collections"]
    lab = next(c for c in carol if c["key"] == "lab-catalog")
    assert lab["state"] == "published" and lab["current_release"].startswith("dapper:ResultCollection.")
    assert lab["organization"] == {"key": "carol-lab", "name": "Carol's lab"} and lab["kind"] == "objects"
    assert lab["last_activity_at"].endswith("Z")
    assert "catalog-test" not in [c["key"] for c in carol]


def test_public_collection_routes_name_the_organization_and_list_open_only_collections():
    listed = {c["id"]: c for c in web.get("/v1/collections").json()["collections"]}
    assert listed["lab-catalog"]["organization"] == {"key": "carol-lab", "name": "Carol's lab"}
    assert listed["lab-catalog"]["state"] == "published"
    # catalog-test has only an open release (legacy-1): listed, state open, no release, no organization.
    assert listed["catalog-test"]["state"] == "open" and listed["catalog-test"]["current_release"] is None
    assert listed["catalog-test"]["organization"] is None and listed["catalog-test"]["version"] is None
    one = web.get("/v1/collections/lab-catalog").json()
    assert one["organization"] == {"key": "carol-lab", "name": "Carol's lab"}
    assert web.get("/v1/collections/catalog-test").json()["organization"] is None
    text = web.get("/v1/collections").text + web.get("/v1/collections/lab-catalog").text
    assert "@example.org" not in text
    graphql = web.post("/v1/graphql", json={"query": "{ collections { id state organization { key name } } }"})
    found = {c["id"]: c for c in graphql.json()["data"]["collections"]}
    assert found["lab-catalog"]["organization"] == {"key": "carol-lab", "name": "Carol's lab"}
    assert found["catalog-test"] == {"id": "catalog-test", "state": "open", "organization": None}


def test_assign_collection_is_a_dry_run_unless_applied(isolated_db, capsys, monkeypatch):
    import importlib.util

    spec = importlib.util.spec_from_file_location("assign_collection", ROOT / "scripts" / "assign_collection.py")
    script = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(script)
    assert script.main(["catalog-test", "carol-lab", "--db", isolated_db]) == 0
    assert "dry run  catalog-test: no organization (legacy) -> carol-lab" in capsys.readouterr().out
    assert _rows("SELECT organization FROM collections WHERE collection_key = 'catalog-test'") == [{"organization": None}]
    assert script.main(["catalog-test", "no-such-org", "--db", isolated_db, "--apply"]) == 1
    assert script.main(["no-such-collection", "carol-lab", "--db", isolated_db, "--apply"]) == 1
    assert script.main(["catalog-test", "carol-lab", "--db", isolated_db, "--apply"]) == 0
    assert _rows("SELECT organization FROM collections WHERE collection_key = 'catalog-test'") == \
        [{"organization": "carol-lab"}]
    # Already in another organization: moved only with --move.
    assert script.main(["catalog-test", "frank", "--db", isolated_db, "--apply"]) == 1
    # Assigned, it is the organization's: carol publishes to it without being an admin.
    carol = login("carol@example.org")
    assert web.post("/v1/collections/catalog-test/releases", json={"version": "assigned-1"},
                    headers=bearer(carol)).status_code == 201
    # MySQL needs --confirm-mysql, even for a dry run (the refusal comes before any connection).
    monkeypatch.setattr(script.db, "MYSQL_HOST", "mysql.example.org")
    assert script.main(["catalog-test", "frank"]) == 2


def test_the_slug_of_an_email():
    assert orgs.slug("chase.yakaboski@x.org") == "chase-yakaboski"
    assert orgs.slug("A+B__c@x.org") == "a-b-c"
    assert orgs.slug("...@x.org") == "user"


def test_the_contract_lists_the_account_routes():
    import yaml

    contract = yaml.safe_load(web.get("/v1/openapi.yaml").text)
    for path in ("/v1/account/me", "/v1/account/collections", "/v1/account/organizations",
                 "/v1/account/organizations/{org}", "/v1/account/organizations/{org}/members",
                 "/v1/account/organizations/{org}/members/{email}/role",
                 "/v1/account/organizations/{org}/members/{email}/remove", "/v1/account/device/{user_code}",
                 "/v1/account/device/{user_code}/approve", "/v1/account/device/{user_code}/deny",
                 "/v1/auth/whoami", "/v1/publish/{collection}/docs", "/v1/collections/{collection}/docs",
                 "/v1/collections/{collection}/docs/{page}"):
        assert path in contract["paths"], path


def test_an_email_is_never_taken_for_a_name():
    """Some accounts' display name is their email; public routes show a personal organization's name."""
    me = web.get("/v1/account/me", headers=read("named@example.org", name="named@example.org")).json()
    assert me["name"] is None and me["organizations"][0]["name"] == "named"
