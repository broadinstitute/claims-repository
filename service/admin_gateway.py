"""Who may call the admin API: the claims admin console's server, only.

The console (/admin in frontend/, a Next.js app on Vercel) signs users in with Google and
admits the approved admins on its ADMIN_EMAILS list, the one list of admins. Its SERVER then calls /v1/admin/api/* with a
short-lived HS256 assertion signed with CLAIMS_ADMIN_GATEWAY_SECRET, the
secret both deployments share (the reveal gateway pattern). Browsers never
hold this credential, and the API never trusts an identity a browser sends.

An assertion must carry:
  iss  CLAIMS_ADMIN_GATEWAY_ISSUER    (default claims-admin)
  aud  CLAIMS_ADMIN_GATEWAY_AUDIENCE  (default claims-api)
  iat, exp (lifetime at most MAX_LIFETIME seconds), jti, sub
  purpose  "admin_read" for the read API, "admin_write" for the write routes
           (collection registration, deposit keys), "auth_event" for the
           sign-in audit, "device_approve" for looking up, approving and
           denying a CLI sign-in (service/device_login.py)
For admin_read, admin_write and device_approve: email + email_verified true. Which emails are
admins is the console's decision alone (the API's CLAIMS_ADMIN_EMAILS, service/orgs.py,
decides only who may publish to a legacy collection): only its server holds the secret, so
an assertion it signed already names an approved admin (a second list here
would protect nothing against a leaked secret, which can name any email). A
purpose is
never accepted in place of another: a read assertion cannot call a write
route, nor a write assertion a read route. The registration routes are
additionally off unless the API process sets CLAIMS_COLLECTION_ROOTS
(service/admin.py); the deposit-key routes are not.

The account API (/v1/account/*, service/account.py) is a separate set of
purposes, signed with the same secret by the site's server for ANY signed-in
Google user (no admin list): "user_read" for its GET routes, "user_write" for
its POST routes, and "device_approve" for a user approving or denying their
own CLI sign-in. For these, the user is `sub` (lower-cased), and the assertion
must carry `email_verified: true`; an `email` claim, when present, must be the
same address. An account assertion never opens an admin route: user_read and
user_write are accepted only on /v1/account routes, and the admin read and
write purposes are not accepted there.
"""
from __future__ import annotations

import os

import jwt
from fastapi import HTTPException
from starlette.requests import Request

MAX_LIFETIME = 600
MIN_SECRET = 32


SECRET = os.environ.get("CLAIMS_ADMIN_GATEWAY_SECRET", "")
ISSUER = os.environ.get("CLAIMS_ADMIN_GATEWAY_ISSUER", "claims-admin")
AUDIENCE = os.environ.get("CLAIMS_ADMIN_GATEWAY_AUDIENCE", "claims-api")


def _claims(request: Request, purpose: str) -> dict:
    if len(SECRET) < MIN_SECRET:
        raise HTTPException(status_code=503, detail="The admin API is not configured on this deployment.")
    header = request.headers.get("authorization", "")
    if not header.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Admin assertion required.")
    try:
        claims = jwt.decode(
            header[7:].strip(), SECRET, algorithms=["HS256"], audience=AUDIENCE, issuer=ISSUER,
            options={"require": ["exp", "iat", "jti", "sub"]}, leeway=30,
        )
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired admin assertion.")
    if claims["exp"] - claims["iat"] > MAX_LIFETIME:
        raise HTTPException(status_code=401, detail="Admin assertion lifetime is too long.")
    if claims.get("purpose") != purpose:
        raise HTTPException(status_code=403, detail="Admin assertion is not valid for this operation.")
    return claims


def _admin(request: Request, purpose: str) -> dict:
    claims = _claims(request, purpose)
    email = str(claims.get("email") or "").strip().lower()
    if not email or claims.get("email_verified") is not True:
        raise HTTPException(status_code=403, detail="Admin assertion has no verified email.")
    return {"email": email, "name": claims.get("name")}


def require_admin(request: Request) -> dict:
    """FastAPI dependency for the read API: an approved, verified admin."""
    return _admin(request, "admin_read")


def require_admin_write(request: Request) -> dict:
    """FastAPI dependency for the write routes: the same admin checks under
    their own purpose, so a leaked read assertion cannot publish."""
    return _admin(request, "admin_write")


def require_device_approve(request: Request) -> dict:
    """FastAPI dependency for approving a CLI sign-in: its own purpose, so a leaked read or write assertion
    cannot approve a login. The approver's email comes from the assertion, never from the request body."""
    return _admin(request, "device_approve")


def require_auth_event(request: Request) -> dict:
    """FastAPI dependency for the console's sign-in audit writes."""
    return _claims(request, "auth_event")


# --- the account API (any signed-in user) ---------------------------------------------------------------------

def _user(request: Request, purpose: str) -> dict:
    claims = _claims(request, purpose)
    email = str(claims.get("sub") or "").strip().lower()
    if not email or "@" not in email or claims.get("email_verified") is not True:
        raise HTTPException(status_code=403, detail="Account assertion has no verified email.")
    claimed = claims.get("email")
    if claimed is not None and str(claimed).strip().lower() != email:
        raise HTTPException(status_code=403, detail="Account assertion names two different emails.")
    name = claims.get("name")
    return {"email": email, "name": name if isinstance(name, str) else None}


def require_user_read(request: Request) -> dict:
    """FastAPI dependency for the account API's reads: {email, name} of a verified Google user."""
    return _user(request, "user_read")


def require_user_write(request: Request) -> dict:
    """FastAPI dependency for the account API's writes (organizations and members)."""
    return _user(request, "user_write")


def require_user_device(request: Request) -> dict:
    """FastAPI dependency for a user approving or denying their own CLI sign-in (purpose device_approve, the
    approver is `sub`)."""
    return _user(request, "device_approve")
