"""The account API: a signed-in user's organizations and collections, and approving their own CLI sign-in
(docs/organizations.md, docs/cli-login.md).

Called only by the site's server (frontend/), never by a browser: every request carries the server's short-lived
gateway assertion (service/admin_gateway.py) with purpose `user_read` (GET), `user_write` (POST) or
`device_approve` (the device routes), `sub` = the user's verified Google email. There is no admin list here: any
verified Google account has an account. Every call makes the user's row and personal organization on first sight.

    GET  /v1/account/me
    GET  /v1/account/collections
    POST /v1/account/organizations                               {key, name}
    GET  /v1/account/organizations/{org}                         members only
    POST /v1/account/organizations/{org}/members                 {email, role}, owners
    POST /v1/account/organizations/{org}/members/{email}/role    {role}, owners
    POST /v1/account/organizations/{org}/members/{email}/remove  owners (or the member themselves)
    POST /v1/account/collections/{key}/star | /unstar            idempotent (service/stars.py)
    GET  /v1/account/stars                                       the user's starred collections, newest first
    GET  /v1/account/device/{user_code}
    POST /v1/account/device/{user_code}/approve | /deny
"""
from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from starlette.concurrency import run_in_threadpool

from . import admin_gateway as gateway
from . import db, device_login, orgs, stars

router = APIRouter(prefix="/v1/account", include_in_schema=False)

NO_STORE = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}
NO_CODE = "No sign-in is waiting with this code. It may have expired (10 minutes) or been decided already."


def _json(data, status: int = 200) -> Response:
    return Response(json.dumps(data), status_code=status, media_type="application/json", headers=NO_STORE)


def _run(fn, user: dict, *args, write: bool = False):
    """fn(con, email, *args) on its own connection, after the user's row is made or touched. OrgErrors become their
    HTTP status. `write`: fn runs in one transaction."""
    con = db.connect()
    try:
        orgs.ensure_user(con, user["email"], user.get("name"))
        if write:
            with con:
                return fn(con, user["email"], *args)
        return fn(con, user["email"], *args)
    except orgs.OrgError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.detail)
    finally:
        con.close()


async def _body(request: Request) -> dict:
    try:
        body = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Send a JSON object.")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Send a JSON object.")
    return body


def _me(con, email: str) -> dict:
    found = orgs.user(con, email)
    return {"email": email, "name": found["name"], "personal_org": found["personal_org"],
            "is_admin": orgs.is_admin(email), "organizations": orgs.memberships(con, email)}


@router.get("/me")
async def me(user: dict = Depends(gateway.require_user_read)):
    """The signed-in user, whether they are one of the API's admins, and their organizations."""
    return _json(await run_in_threadpool(_run, _me, user))


@router.get("/collections")
async def my_collections(user: dict = Depends(gateway.require_user_read)):
    """Every collection in the user's organizations, and each legacy collection they published or opened."""
    def run(con, email):
        return {"collections": orgs.account_collections(con, email)}
    return _json(await run_in_threadpool(_run, run, user))


@router.post("/collections/{key}/star")
async def star_collection(key: str, user: dict = Depends(gateway.require_user_write)):
    """Star a collection: {collection, starred: true, stars}. Starring it again changes nothing. 404 when there is
    no such collection."""
    return _json(await run_in_threadpool(_run, lambda con, email: stars.star(con, key, email), user, write=True))


@router.post("/collections/{key}/unstar")
async def unstar_collection(key: str, user: dict = Depends(gateway.require_user_write)):
    """Take back a star: {collection, starred: false, stars}. Idempotent. 404 when there is no such collection."""
    return _json(await run_in_threadpool(_run, lambda con, email: stars.unstar(con, key, email), user, write=True))


@router.get("/stars")
async def my_stars(user: dict = Depends(gateway.require_user_read)):
    """The collections the user starred, newest star first."""
    return _json(await run_in_threadpool(_run, lambda con, email: {"collections": stars.my_stars(con, email)}, user))


@router.post("/organizations")
async def create_organization(request: Request, user: dict = Depends(gateway.require_user_write)):
    """A team organization; the caller becomes its owner. 409 when the key is taken."""
    body = await _body(request)
    return _json(await run_in_threadpool(_run, lambda con, email: orgs.create_team(con, body.get("key"),
                                                                                    body.get("name"), email),
                                         user, write=True), status=201)


@router.get("/organizations/{org}")
async def organization(org: str, user: dict = Depends(gateway.require_user_read)):
    """An organization's members and collections, for its members."""
    return _json(await run_in_threadpool(_run, lambda con, email: orgs.detail(con, org, email), user))


@router.post("/organizations/{org}/members")
async def add_member(org: str, request: Request, user: dict = Depends(gateway.require_user_write)):
    """Add a member by email (owners). `added` is false when they already were one."""
    body = await _body(request)
    return _json(await run_in_threadpool(
        _run, lambda con, email: orgs.add_member(con, org, email, body.get("email"), body.get("role", "member")),
        user, write=True))


@router.post("/organizations/{org}/members/{member}/role")
async def set_role(org: str, member: str, request: Request, user: dict = Depends(gateway.require_user_write)):
    """Change a member's role (owners). The last owner stays an owner."""
    body = await _body(request)
    return _json(await run_in_threadpool(
        _run, lambda con, email: orgs.set_role(con, org, email, member, body.get("role")), user, write=True))


@router.post("/organizations/{org}/members/{member}/remove")
async def remove_member(org: str, member: str, user: dict = Depends(gateway.require_user_write)):
    """Remove a member (owners, or a member leaving). The last owner cannot be removed."""
    return _json(await run_in_threadpool(
        _run, lambda con, email: orgs.remove_member(con, org, email, member), user, write=True))


# --- approving one's own CLI sign-in ------------------------------------------------------------------------------

def _user_code(raw: str) -> str:
    code = device_login.normalize_user_code(raw)
    if code is None:
        raise HTTPException(status_code=404, detail="No sign-in is waiting with this code. Check it, or run `odore "
                                                    "login` again.")
    return code


def decide(user_code: str, email: str, name: str | None, approve: bool) -> dict:
    """Approve or deny a pending sign-in as `email`, making their user row first (as the admin route does)."""
    con = db.connect()
    try:
        orgs.ensure_user(con, email, name)
        with con:
            decided = device_login.decide(con, user_code, email, approve)
    finally:
        con.close()
    if decided is None:
        raise HTTPException(status_code=404, detail=NO_CODE)
    return decided


@router.get("/device/{user_code}")
async def device_request(user_code: str, _: dict = Depends(gateway.require_user_device)):
    """A pending CLI sign-in: the host and IP that asked, the client, and when (as GET /v1/admin/api/device/...)."""
    code = _user_code(user_code)

    def run():
        con = db.connect()
        try:
            return device_login.pending(con, code)
        finally:
            con.close()
    found = await run_in_threadpool(run)
    if found is None:
        raise HTTPException(status_code=404, detail=NO_CODE)
    return _json(found)


@router.post("/device/{user_code}/approve")
async def device_approve(user_code: str, user: dict = Depends(gateway.require_user_device)):
    """Approve a CLI sign-in for oneself: the CLI's next poll receives a publisher token for this email."""
    return _json(await run_in_threadpool(decide, _user_code(user_code), user["email"], user.get("name"), True))


@router.post("/device/{user_code}/deny")
async def device_deny(user_code: str, user: dict = Depends(gateway.require_user_device)):
    return _json(await run_in_threadpool(decide, _user_code(user_code), user["email"], user.get("name"), False))
