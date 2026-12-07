"""Users, organizations, and who may publish to a collection (docs/organizations.md).

A user is a verified Google email, stored lower case. A user row is made the first time the site's server calls
the account API for that email (service/account.py) or the email approves a CLI sign-in; with it comes the user's
personal organization (key: a slug of the email's local part, `-2`, `-3`, ... when taken; the user is its only
owner and no one else can be added). Anyone signed in may create a team organization and becomes its owner; owners
add and remove members and change roles, and an organization always keeps at least one owner. A member may be
added by email before that person has ever signed in.

A collection belongs to at most one organization (collections.organization). Publishing (`/v1/publish/...`), a
login's deposits, opening and closing object releases, and pushing a collection's docs are allowed to a
`odore login` (its token's email) when

  - the collection has an organization and the email is a member of it (any role); or
  - the collection is new, the request names an organization (default: the user's personal one) and the email is
    a member of it; the collection is then created in that organization; or
  - the collection is a legacy one (it exists but belongs to no organization) and the email is one of the API's
    admins: CLAIMS_ADMIN_EMAILS (comma or space separated; ADMIN_EMAILS when that is unset). Unset means no admins.

Deposit keys (X-API-Key) are not affected: their collection grants decide (service/api_keys.py).
"""
from __future__ import annotations

import os
import re

from . import device_login

KEY_RE = re.compile(r"[a-z0-9][a-z0-9._-]{0,63}\Z")
EMAIL_RE = re.compile(r"[^@\s]{1,64}@[^@\s]{1,253}\Z")
ROLES = ("owner", "member")
KINDS = ("personal", "team")
MAX_NAME = 120


class OrgError(Exception):
    status = 400

    def __init__(self, detail: str):
        super().__init__(detail)
        self.detail = detail


class Invalid(OrgError):
    status = 400


class Forbidden(OrgError):
    status = 403


class NotFound(OrgError):
    status = 404


class Conflict(OrgError):
    status = 409


# --- small helpers ---------------------------------------------------------------------------------------------

def _now() -> str:
    return device_login._fmt(device_login._now())


def iso(value) -> str | None:
    return device_login.iso(value)


def _integrity(exc: BaseException) -> bool:
    """A unique or primary key clash (sqlite3 or PyMySQL)."""
    return type(exc).__name__ == "IntegrityError"


def normalize_email(value) -> str:
    """An email as stored: trimmed, lower case. Invalid when it cannot be an email."""
    if not isinstance(value, str):
        raise Invalid("email must be an email address")
    email = value.strip().lower()
    if len(email) > 320 or not EMAIL_RE.match(email) or not email.isprintable():
        raise Invalid(f"{value[:80]!r} is not an email address")
    return email


def _name(value, what: str = "name") -> str:
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > MAX_NAME or not value.isprintable():
        raise Invalid(f"{what} must be 1-{MAX_NAME} printable characters")
    return value.strip()


def _role(value) -> str:
    if value not in ROLES:
        raise Invalid(f"role is one of {', '.join(ROLES)}")
    return value


def _org_key(value) -> str:
    if not isinstance(value, str) or not KEY_RE.match(value):
        raise Invalid("an organization key is 1-64 characters: lower-case letters, digits, '.', '_' or '-', "
                      "starting with a letter or digit")
    return value


def admin_emails() -> set[str]:
    """The API's admins: CLAIMS_ADMIN_EMAILS (or ADMIN_EMAILS), read on every call. Unset: nobody."""
    raw = os.environ.get("CLAIMS_ADMIN_EMAILS")
    if raw is None:
        raw = os.environ.get("ADMIN_EMAILS", "")
    return {e.strip().lower() for e in re.split(r"[\s,;]+", raw) if e.strip()}


def is_admin(email: str | None) -> bool:
    return bool(email) and email.strip().lower() in admin_emails()


def _audit(con, event: str, email: str | None, detail: str) -> None:
    device_login._audit(con, event, email, detail)


# --- users --------------------------------------------------------------------------------------------------

def slug(email: str) -> str:
    """The personal organization key an email asks for: its local part, lower case, runs of other characters as
    one '-' (chase.yakaboski@x -> chase-yakaboski)."""
    local = email.split("@", 1)[0].lower()
    base = re.sub(r"[^a-z0-9]+", "-", local).strip("-")[:56].strip("-")
    return base or "user"


def user(con, email: str) -> dict | None:
    row = con.execute("SELECT email, name, personal_org, created_at, last_seen_at FROM users WHERE email = ?",
                      (email,)).fetchone()
    return dict(row) if row is not None else None


def ensure_user(con, email: str, name: str | None = None) -> dict:
    """The user row for a verified email, made on first sight with its personal organization ("upsert on
    sight"); records last_seen_at, and the name when one is given. Commits its own transaction: call it on a
    connection with no transaction open. Safe against concurrent first calls (a key clash is retried)."""
    email = normalize_email(email)
    if name is not None:
        try:
            name = _name(name)
        except Invalid:
            name = None
        if name and "@" in name:  # some accounts' display name is their email: never shown as a name
            name = None
    for _attempt in range(10):
        try:
            with con:
                now = _now()
                found = user(con, email)
                if found is not None:
                    if name and name != found["name"]:
                        con.execute("UPDATE users SET name = ?, last_seen_at = ? WHERE email = ?", (name, now, email))
                        # A personal organization named only by its key takes the user's name once it is known.
                        con.execute("UPDATE organizations SET name = ? WHERE org_key = ? AND kind = 'personal' AND "
                                    "name = org_key", (name, found["personal_org"]))
                        found["name"] = name
                    else:
                        con.execute("UPDATE users SET last_seen_at = ? WHERE email = ?", (now, email))
                    return found
                base = slug(email)
                taken = {r["org_key"] for r in con.execute(
                    "SELECT org_key FROM organizations WHERE org_key = ? OR org_key LIKE ?", (base, base + "-%"))}
                key = base
                n = 2
                while key in taken:
                    key, n = f"{base}-{n}", n + 1
                con.execute("INSERT INTO organizations (org_key, name, kind, created_by, created_at) "
                            "VALUES (?, ?, 'personal', ?, ?)", (key, name or key, email, now))
                con.execute("INSERT INTO organization_members (org_key, email, role, added_by, added_at) "
                            "VALUES (?, ?, 'owner', ?, ?)", (key, email, email, now))
                con.execute("INSERT INTO users (email, name, personal_org, created_at, last_seen_at) "
                            "VALUES (?, ?, ?, ?, ?)", (email, name, key, now, now))
                _audit(con, "user_created", email, f"personal organization {key}")
                return {"email": email, "name": name, "personal_org": key, "created_at": now, "last_seen_at": now}
        except Exception as exc:  # noqa: BLE001 - a concurrent first sight, or a key someone took meanwhile
            if not _integrity(exc):
                raise
    raise Conflict("could not create the user's personal organization; try again")


# --- organizations ------------------------------------------------------------------------------------------

def organization(con, key: str) -> dict | None:
    if not isinstance(key, str) or not KEY_RE.match(key):
        return None
    row = con.execute("SELECT org_key, name, kind, created_by, created_at FROM organizations WHERE org_key = ?",
                      (key,)).fetchone()
    return dict(row) if row is not None else None


def ref(con, key: str | None) -> dict | None:
    """{key, name} of an organization, as public routes show it; None for none."""
    if not key:
        return None
    org = organization(con, key)
    return {"key": key, "name": org["name"] if org else key}


def refs(con, keys) -> dict[str, dict]:
    keys = sorted({k for k in keys if k})
    out = {}
    for i in range(0, len(keys), 200):
        part = keys[i:i + 200]
        for r in con.execute(f"SELECT org_key, name FROM organizations WHERE org_key IN ({','.join('?' * len(part))})",
                             part):
            out[r["org_key"]] = {"key": r["org_key"], "name": r["name"]}
    return {k: out.get(k, {"key": k, "name": k}) for k in keys}


def role_of(con, key: str, email: str, lock: bool = False) -> str | None:
    row = con.execute("SELECT role FROM organization_members WHERE org_key = ? AND email = ?"
                      + (con.dialect.lock_share if lock else ""), (key, email)).fetchone()
    return row["role"] if row is not None else None


def memberships(con, email: str) -> list[dict]:
    """[{key, name, kind, role}] of every organization the email belongs to: the personal one first."""
    rows = con.execute("SELECT o.org_key, o.name, o.kind, m.role FROM organization_members m JOIN organizations o "
                       "ON o.org_key = m.org_key WHERE m.email = ? ORDER BY o.kind, o.org_key", (email,)).fetchall()
    return [{"key": r["org_key"], "name": r["name"], "kind": r["kind"], "role": r["role"]} for r in rows]


def create_team(con, key, name, email: str) -> dict:
    """A team organization, owned by its creator. Conflict when the key is taken. No commit."""
    key, name = _org_key(key), _name(name)
    if organization(con, key) is not None:
        raise Conflict(f"the organization key {key!r} is taken")
    now = _now()
    try:
        con.execute("INSERT INTO organizations (org_key, name, kind, created_by, created_at) VALUES (?, ?, 'team', ?, ?)",
                    (key, name, email, now))
    except Exception as exc:  # noqa: BLE001
        if _integrity(exc):
            raise Conflict(f"the organization key {key!r} is taken") from exc
        raise
    con.execute("INSERT INTO organization_members (org_key, email, role, added_by, added_at) VALUES (?, ?, 'owner', ?, ?)",
                (key, email, email, now))
    _audit(con, "organization_created", email, f"{key} ({name})")
    return {"key": key, "name": name, "kind": "team", "role": "owner"}


def _member_org(con, key: str, email: str) -> tuple[dict, str]:
    org = organization(con, key)
    if org is None:
        raise NotFound(f"no organization {key!r}")
    role = role_of(con, key, email)
    if role is None:
        raise Forbidden(f"{email} is not a member of the organization {key}")
    return org, role


def _owner_org(con, key: str, email: str) -> dict:
    org, role = _member_org(con, key, email)
    if role != "owner":
        raise Forbidden(f"only an owner of {key} may change its members")
    return org


def org_collections(con, key: str) -> list[dict]:
    rows = con.execute("SELECT c.collection_key, c.title, oc.collection_key AS objects FROM collections c LEFT JOIN "
                       "object_collections oc ON oc.collection_key = c.collection_key WHERE c.organization = ? "
                       "ORDER BY c.collection_key", (key,)).fetchall()
    return [{"key": r["collection_key"], "title": r["title"], "kind": "objects" if r["objects"] else "files"}
            for r in rows]


def detail(con, key: str, email: str) -> dict:
    """An organization as a member sees it: its members (with whether each has signed in) and collections."""
    org, role = _member_org(con, key, email)
    members = [{"email": r["email"], "name": r["name"], "role": r["role"], "added_at": iso(r["added_at"]),
                "signed_in": r["signed_in"] is not None}
               for r in con.execute("SELECT m.email, m.role, m.added_at, u.name, u.email AS signed_in FROM "
                                    "organization_members m LEFT JOIN users u ON u.email = m.email WHERE m.org_key = ? "
                                    "ORDER BY CASE m.role WHEN 'owner' THEN 0 ELSE 1 END, m.email", (key,))]
    return {"key": key, "name": org["name"], "kind": org["kind"], "role": role, "members": members,
            "collections": org_collections(con, key)}


def _owners(con, key: str) -> list[str]:
    return [r["email"] for r in con.execute(
        f"SELECT email FROM organization_members WHERE org_key = ? AND role = 'owner'{con.dialect.lock_update}", (key,))]


def add_member(con, key: str, actor: str, email, role) -> dict:
    """Add a member (owners only). An existing member keeps their role: `added` is false. No commit."""
    org = _owner_org(con, key, actor)
    email, role = normalize_email(email), _role(role)
    if org["kind"] == "personal":
        raise Conflict(f"{key} is a personal organization: no one else can be added. Create a team organization")
    current = role_of(con, key, email, lock=True)
    if current is not None:
        return {"email": email, "role": current, "added": False}
    try:
        con.execute("INSERT INTO organization_members (org_key, email, role, added_by, added_at) VALUES (?, ?, ?, ?, ?)",
                    (key, email, role, actor, _now()))
    except Exception as exc:  # noqa: BLE001 - added concurrently
        if _integrity(exc):
            return {"email": email, "role": role_of(con, key, email) or role, "added": False}
        raise
    _audit(con, "organization_member_added", actor, f"{key}: {email} as {role}")
    return {"email": email, "role": role, "added": True}


def set_role(con, key: str, actor: str, email, role) -> dict:
    """Change a member's role (owners only); the last owner cannot be made a member. No commit."""
    org = _owner_org(con, key, actor)
    email, role = normalize_email(email), _role(role)
    owners = _owners(con, key)
    current = role_of(con, key, email, lock=True)
    if current is None:
        raise NotFound(f"{email} is not a member of {key}")
    if current == role:
        return {"email": email, "role": role}
    if org["kind"] == "personal":
        raise Conflict(f"{key} is a personal organization: its one member stays its owner")
    if current == "owner" and owners == [email]:
        raise Conflict(f"{email} is the last owner of {key}; make someone else an owner first")
    con.execute("UPDATE organization_members SET role = ? WHERE org_key = ? AND email = ?", (role, key, email))
    _audit(con, "organization_role_changed", actor, f"{key}: {email} {current} -> {role}")
    return {"email": email, "role": role}


def remove_member(con, key: str, actor: str, email) -> dict:
    """Remove a member (owners; or a member removing themselves). The last owner cannot be removed. No commit."""
    email = normalize_email(email)
    if email != actor:
        org = _owner_org(con, key, actor)
    else:
        org, _ = _member_org(con, key, actor)
    owners = _owners(con, key)
    current = role_of(con, key, email, lock=True)
    if current is None:
        raise NotFound(f"{email} is not a member of {key}")
    if org["kind"] == "personal":
        raise Conflict(f"{key} is a personal organization: its owner cannot be removed")
    if current == "owner" and owners == [email]:
        raise Conflict(f"{email} is the last owner of {key}; make someone else an owner first")
    con.execute("DELETE FROM organization_members WHERE org_key = ? AND email = ?", (key, email))
    _audit(con, "organization_member_removed", actor, f"{key}: {email}")
    return {"email": email, "removed": True}


# --- who may publish ------------------------------------------------------------------------------------------

def collection_org(con, collection: str) -> tuple[bool, str | None]:
    """(whether the collection exists, its organization). A collection exists once it has a `collections` row
    (a push begun, a definition registered, a release recorded), an object collection definition, or a release."""
    row = con.execute("SELECT organization FROM collections WHERE collection_key = ?", (collection,)).fetchone()
    if row is not None:
        return True, row["organization"]
    for sql in ("SELECT 1 FROM object_collections WHERE collection_key = ?",
                "SELECT 1 FROM collection_releases WHERE collection_key = ? LIMIT 1"):
        if con.execute(sql, (collection,)).fetchone():
            return True, None
    return False, None


def _not_member(con, email: str, collection: str, org: str) -> str:
    named = organization(con, org)
    label = f"{org} ({named['name']})" if named and named["name"] != org else org
    return (f"{email} may not publish to {collection}: it belongs to the organization {label}, and {email} is not a "
            f"member. Ask an owner of {org} to add you (on the site: Account, Organizations, {org}).")


def _legacy(email: str, collection: str) -> str:
    return (f"{email} may not publish to {collection}: it belongs to no organization yet, so only the API's admins may "
            "publish to it. Ask an admin to assign it to an organization (scripts/assign_collection.py), and an owner "
            "of that organization to add you.")


def login_refusal(con, email: str, collection: str) -> str | None:
    """Why a login may not write into an existing collection (deposits, opening and closing a release), or None
    when it may. A collection that does not exist is not refused here: the write finds nothing to write into."""
    exists, org = collection_org(con, collection)
    if not exists:
        return None
    if org:
        return None if role_of(con, org, email, lock=True) else _not_member(con, email, collection, org)
    return None if is_admin(email) else _legacy(email, collection)


def authorize_publish(con, email: str, collection: str, requested=None) -> dict:
    """Whether a login may publish to (or push docs for, or register) a collection:
    {"organization": key or None, "new": bool}. `requested` is the organization the request names (the CLI's
    --org); for a new collection it defaults to the user's personal organization, whose user row must exist
    (ensure_user). Raises Forbidden, Conflict or Invalid."""
    if requested is not None:
        requested = _org_key(requested)
    exists, org = collection_org(con, collection)
    if exists:
        if org:
            if requested is not None and requested != org:
                raise Conflict(f"{collection} belongs to the organization {org}, not {requested}")
            if role_of(con, org, email) is None:
                raise Forbidden(_not_member(con, email, collection, org))
            return {"organization": org, "new": False}
        if requested is not None:
            raise Conflict(f"{collection} belongs to no organization (a legacy collection); publishing cannot move "
                           "it into one. An operator assigns it with scripts/assign_collection.py; publish without "
                           "--org meanwhile")
        if not is_admin(email):
            raise Forbidden(_legacy(email, collection))
        return {"organization": None, "new": False}
    target = requested
    if target is None:
        found = user(con, email)
        if found is None:
            raise Forbidden(f"{email} has no personal organization yet; sign in on the site once, or name one with "
                            "--org")
        target = found["personal_org"]
    if organization(con, target) is None:
        raise Forbidden(f"there is no organization {target!r}: create it on the site (Account, Organizations) first")
    if role_of(con, target, email) is None:
        raise Forbidden(f"{email} is not a member of the organization {target}; ask one of its owners to add you")
    return {"organization": target, "new": True}


def claim_collection(con, collection: str, title: str, description: str | None, org: str) -> None:
    """Create a new collection's row in its organization, inside the caller's transaction. Conflict when another
    request created the collection meanwhile in some other organization (or none)."""
    con.execute(f"{con.dialect.insert_or_ignore} collections (collection_key, title, description, current_release_id, "
                "organization) VALUES (?, ?, ?, NULL, ?)", (collection, title, description, org))
    row = con.execute("SELECT organization FROM collections WHERE collection_key = ?", (collection,)).fetchone()
    if row is None or row["organization"] != org:
        raise Conflict(f"{collection} was created meanwhile by another publisher; run the command again")


# --- what a user sees ---------------------------------------------------------------------------------------

def _latest(*values):
    """The latest of stored times (datetimes from MySQL, text from SQLite), as UTC ISO text."""
    found = []
    for v in values:
        if v is None:
            continue
        try:
            found.append(device_login._parse(v if hasattr(v, "year") else str(v).replace("T", " ")))
        except ValueError:
            continue
    return iso(max(found)) if found else None


def collection_entry(con, key: str, orgs: dict[str, dict] | None = None) -> dict | None:
    """{key, title, kind, organization, current_release, state, last_activity_at} of one collection."""
    row = con.execute("SELECT collection_key, title, current_release_id, organization, updated_at FROM collections "
                      "WHERE collection_key = ?", (key,)).fetchone()
    definition = con.execute("SELECT definition FROM object_collections WHERE collection_key = ?", (key,)).fetchone()
    if row is None and definition is None:
        return None
    title = row["title"] if row is not None else None
    if title is None and definition is not None:
        import json

        record = definition["definition"]
        record = record if isinstance(record, dict) else json.loads(record)
        title = (record.get("manifest") or {}).get("title") or key
    org = row["organization"] if row is not None else None
    current = row["current_release_id"] if row is not None else None
    published = con.execute("SELECT MAX(published_at) AS t FROM collection_releases WHERE collection_key = ?",
                            (key,)).fetchone()["t"]
    obj = con.execute("SELECT MAX(opened_at) AS o, MAX(closed_at) AS c, SUM(CASE WHEN state = 'open' THEN 1 ELSE 0 END) "
                      "AS open_n FROM object_releases WHERE collection_key = ?", (key,)).fetchone()
    deposited = con.execute("SELECT MAX(received_at) AS t FROM deposits WHERE collection_key = ?", (key,)).fetchone()["t"]
    docs = con.execute("SELECT MAX(updated_at) AS t FROM collection_docs WHERE collection_key = ?", (key,)).fetchone()["t"]
    state = "published" if current else "open" if (obj["open_n"] or 0) > 0 else "empty"
    organization_ref = None
    if org:
        organization_ref = (orgs or {}).get(org) or ref(con, org)
    return {"key": key, "title": title, "kind": "objects" if definition is not None else "files",
            "organization": organization_ref, "current_release": current, "state": state,
            "last_activity_at": _latest(published, obj["o"], obj["c"], deposited, docs,
                                        row["updated_at"] if row is not None else None)}


def account_collections(con, email: str) -> list[dict]:
    """Every collection in the user's organizations, plus each legacy collection the user published or opened
    (or closed) a release of. Open-only collections included."""
    mine = memberships(con, email)
    keys = set()
    org_keys = [m["key"] for m in mine]
    for i in range(0, len(org_keys), 200):
        part = org_keys[i:i + 200]
        keys |= {r["collection_key"] for r in con.execute(
            f"SELECT collection_key FROM collections WHERE organization IN ({','.join('?' * len(part))})", part)}
    touched = {r["collection_key"] for r in con.execute(
        "SELECT DISTINCT collection_key FROM collection_releases WHERE published_by = ?", (email,))}
    touched |= {r["collection_key"] for r in con.execute(
        "SELECT DISTINCT collection_key FROM object_releases WHERE opened_by_email = ? OR closed_by_email = ?",
        (email, email))}
    for key in touched:
        exists, org = collection_org(con, key)
        if exists and not org:
            keys.add(key)
    named = refs(con, org_keys)
    out = [collection_entry(con, k, named) for k in sorted(keys)]
    return [e for e in out if e is not None]


def assign(con, collection: str, org: str) -> dict:
    """Put an existing collection into an organization (scripts/assign_collection.py). No commit."""
    org = _org_key(org)
    if organization(con, org) is None:
        raise NotFound(f"no organization {org!r}")
    exists, current = collection_org(con, collection)
    if not exists:
        raise NotFound(f"no collection {collection!r}")
    if con.execute("SELECT 1 FROM collections WHERE collection_key = ?", (collection,)).fetchone() is None:
        # An object collection registered before its row existed (or a release with none): make the row.
        entry = collection_entry(con, collection)
        con.execute("INSERT INTO collections (collection_key, title, description, current_release_id, organization) "
                    "VALUES (?, ?, NULL, NULL, ?)", (collection, (entry or {}).get("title") or collection, org))
    else:
        con.execute("UPDATE collections SET organization = ? WHERE collection_key = ?", (org, collection))
    return {"collection": collection, "from": current, "to": org}
