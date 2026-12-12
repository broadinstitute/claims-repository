"""odore login / whoami / logout: device-code sign-in to a deployed OpenDORE API (docs/cli-login.md).

    odore login [--api prod|qa|URL]     prints a link and a code, waits for approval, saves the token
    odore login --no-wait               prints the link and code and returns at once
    odore login --continue              waits for that code's approval and saves the token
    odore whoami [--api prod|qa|URL]     the email, its organizations (docs/organizations.md) and the token's expiry
    odore logout [--api prod|qa|URL]

Without --api (and without $CLAIMS_API) these use the production API.

Tokens are kept in ~/.config/odore/credentials.json (or $XDG_CONFIG_HOME/odore), mode 0600, one per API
base URL. When that file does not exist but the one the CLI kept under its old name (`claims`,
~/.config/claims/credentials.json) does, the old one is read; anything saved goes to the new file. CLAIMS_TOKEN,
when set, is used instead of the file (unattended runs). A token is never printed.
"""
from __future__ import annotations

import json
import os
import socket
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

PROD = "https://api-prod.hugeampkpnbi.org/api/opendore"
QA = "https://api-qa.hugeampkpnbi.org/api/opendore"
# The names --api (and $CLAIMS_API) accept in place of a URL. Each deployment has its own database, so a login,
# a key and a release belong to one of them.
NAMED = {"prod": PROD, "qa": QA}
# The path the API had before it became OpenDORE; dig-service-platform still routes it to the same service, so a
# login saved under it is good for the new one.
OLD_PATH, NEW_PATH = "/api/claims", "/api/opendore"
CLIENT = "odore-cli/1"


def api_base(value: str | None) -> str:
    """The API base URL: --api (`prod`, `qa` or a URL), else $CLAIMS_API, else prod; without a trailing slash or
    /v1."""
    base = (value or os.environ.get("CLAIMS_API") or PROD).strip()
    base = NAMED.get(base, base).rstrip("/")
    if base.endswith("/v1"):
        base = base[:-3]
    try:
        url = urllib.parse.urlsplit(base)
        url.port  # noqa: B018  (raises on a malformed port)
    except ValueError:
        sys.exit(f"odore: {base} is not a URL.")
    local = url.scheme == "http" and url.hostname in ("127.0.0.1", "localhost", "::1")
    if (url.scheme != "https" and not local) or not url.hostname or url.username or url.password:
        sys.exit(f"odore: {base} is not an https URL. Tokens are only sent over https (or to this machine).")
    return base


def _config_root() -> Path:
    return Path(os.environ.get("XDG_CONFIG_HOME") or str(Path.home() / ".config"))


def credentials_path() -> Path:
    """Where tokens are saved: $XDG_CONFIG_HOME/odore/credentials.json (~/.config/odore/...)."""
    return _config_root() / "odore" / "credentials.json"


def legacy_credentials_path() -> Path:
    """The file the CLI kept before it was renamed from `claims` to `odore`; read only when the new one is missing."""
    return _config_root() / "claims" / "credentials.json"


def _read_path() -> Path:
    """The credentials file read: the new one, else the old one when only that exists."""
    path = credentials_path()
    if not path.exists() and legacy_credentials_path().exists():
        return legacy_credentials_path()
    return path


def _load() -> dict:
    path = _read_path()
    try:
        data = json.loads(path.read_text())
    except FileNotFoundError:
        return {"version": 1, "apis": {}, "pending": {}}
    except (OSError, json.JSONDecodeError) as exc:
        sys.exit(f"odore: cannot read {path}: {exc}. Remove it and run `odore login` again.")
    data.setdefault("apis", {})
    data.setdefault("pending", {})
    return data


def _save(data: dict) -> None:
    """Write the credentials file readable by its owner only: created 0600 (never chmod-ed after the fact), then
    moved into place."""
    path = credentials_path()
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    tmp = path.with_name(f".credentials.{os.getpid()}.tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, "w") as f:
            json.dump(data, f, indent=1, sort_keys=True)
            f.write("\n")
        os.replace(tmp, path)
    finally:
        if tmp.exists():
            tmp.unlink()


def token_for(api: str) -> str | None:
    """The token to send to `api`: CLAIMS_TOKEN, else the saved one."""
    if os.environ.get("CLAIMS_TOKEN"):
        return os.environ["CLAIMS_TOKEN"]
    apis = _load()["apis"]
    saved = apis.get(api)
    if saved is None and api.endswith(NEW_PATH):
        saved = apis.get(api[: -len(NEW_PATH)] + OLD_PATH)
    return (saved or {}).get("token")


def _call(method: str, url: str, body: dict | None = None, token: str | None = None) -> tuple[int, dict]:
    headers = {"Accept": "application/json", "User-Agent": CLIENT}
    data = None
    if body is not None:
        data, headers["Content-Type"] = json.dumps(body).encode(), "application/json"
    if token:
        headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status, json.loads(response.read() or b"{}")
    except urllib.error.HTTPError as exc:
        try:
            return exc.code, json.loads(exc.read() or b"{}")
        except json.JSONDecodeError:
            return exc.code, {}
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        sys.exit(f"odore: cannot reach {url}: {getattr(exc, 'reason', exc)}")


def _detail(body: dict) -> str:
    detail = body.get("detail") or body.get("error_description") or body.get("error")
    return detail if isinstance(detail, str) else json.dumps(body)[:300]


def _start(api: str) -> dict:
    status, body = _call("POST", f"{api}/v1/auth/device", {"client": CLIENT, "host": socket.gethostname()[:255]})
    if status != 200:
        sys.exit(f"odore: could not start a sign-in at {api} ({status}): {_detail(body)}")
    return {"device_code": body["device_code"], "user_code": body["user_code"],
            "verification_uri": body["verification_uri"], "verification_uri_complete": body["verification_uri_complete"],
            "interval": int(body.get("interval") or 5), "expires_at": time.time() + int(body.get("expires_in") or 600)}


def _instructions(api: str, pending: dict) -> None:
    minutes = max(1, round((pending["expires_at"] - time.time()) / 60))
    print(f"To sign in to {api}:\n"
          f"  open        {pending['verification_uri_complete']}\n"
          f"  and confirm {pending['user_code']}\n"
          f"Sign in there with your Google account and approve. The code expires in {minutes} minutes.",
          flush=True)


def _wait(api: str, pending: dict) -> dict:
    """Poll until the code is approved (the token), or ends."""
    interval = pending["interval"]
    print("waiting for approval...", flush=True)
    while True:
        if time.time() > pending["expires_at"]:
            sys.exit("odore: the code expired before it was approved. Run `odore login` again.")
        time.sleep(interval)
        status, body = _call("POST", f"{api}/v1/auth/device/token", {"device_code": pending["device_code"]})
        if status == 200:
            return body
        error = body.get("error")
        if error == "authorization_pending":
            continue
        if error == "slow_down":
            interval += 5
            continue
        if error == "access_denied":
            sys.exit("odore: the sign-in was denied in the console.")
        if error in ("expired_token", "invalid_grant"):
            sys.exit("odore: the code expired or was already used. Run `odore login` again.")
        sys.exit(f"odore: sign-in failed ({status}): {_detail(body)}")


def _finish(api: str, issued: dict) -> None:
    data = _load()
    data["apis"][api] = {"token": issued["access_token"], "token_id": issued["token_id"], "email": issued["email"],
                         "expires_at": issued.get("expires_at"),
                         "saved_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
    data["pending"].pop(api, None)
    _save(data)
    print(f"Signed in to {api} as {issued['email']} ({issued['token_id']}). "
          f"The token expires {(issued.get('expires_at') or '')[:10]} and is saved in {credentials_path()}.")
    if os.environ.get("CLAIMS_TOKEN"):
        print("note: CLAIMS_TOKEN is set, so commands send it instead of this token until you unset it.")


def cmd_login(args) -> None:
    api = api_base(args.api)
    if args.no_wait and args.resume:
        sys.exit("odore: use either --no-wait or --continue")
    if args.resume:
        pending = _load()["pending"].get(api)
        if not pending:
            sys.exit(f"odore: no sign-in is waiting for {api}. Run `odore login --no-wait` first.")
        print(f"Continuing the sign-in with code {pending['user_code']}.", flush=True)
        _finish(api, _wait(api, pending))
        return
    pending = _start(api)
    _instructions(api, pending)
    if args.no_wait:
        data = _load()
        data["pending"][api] = pending
        _save(data)
        print("After approving, run:  odore login --continue" + (f" --api {api}" if args.api else ""))
        return
    try:
        issued = _wait(api, pending)
    except KeyboardInterrupt:
        sys.exit("\nodore: sign-in stopped. The code expires on its own.")
    _finish(api, issued)


def cmd_whoami(args) -> None:
    api = api_base(args.api)
    token = token_for(api)
    if not token:
        sys.exit(f"odore: not signed in to {api}. Run `odore login`.")
    status, body = _call("GET", f"{api}/v1/auth/whoami", token=token)
    if status == 401:
        sys.exit(f"odore: the token for {api} is expired or revoked. Run `odore login`.")
    if status != 200:
        sys.exit(f"odore: whoami failed ({status}): {_detail(body)}")
    source = "CLAIMS_TOKEN" if os.environ.get("CLAIMS_TOKEN") else str(_read_path())
    token = body.get("token") or {"token_id": body.get("token_id"), "expires_at": body.get("expires_at")}
    print(f"{body['email']} at {api}\n  token {token.get('token_id') or '-'}, expires {token.get('expires_at')} "
          f"(from {source})")
    organizations = body.get("organizations")
    if organizations is not None:
        print("  organizations: " + (", ".join(f"{o['key']} ({o['kind']}, {o['role']})" for o in organizations)
                                     or "none"))


def cmd_logout(args) -> None:
    api = api_base(args.api)
    data = _load()
    saved = data["apis"].get(api)
    token = os.environ.get("CLAIMS_TOKEN") or (saved or {}).get("token")
    if not token:
        sys.exit(f"odore: not signed in to {api}.")
    status, body = _call("POST", f"{api}/v1/auth/logout", token=token)
    if status == 200:
        print(f"Revoked {body.get('token_id')} at {api}.")
    elif status == 401:
        print(f"The token for {api} was already expired or revoked.")
    else:
        sys.exit(f"odore: logout failed ({status}): {_detail(body)}. The token was kept; try again.")
    if saved and (not os.environ.get("CLAIMS_TOKEN") or saved.get("token") == token):
        data["apis"].pop(api, None)
        _save(data)
        print(f"Removed it from {credentials_path()}.")
    if os.environ.get("CLAIMS_TOKEN"):
        print("note: CLAIMS_TOKEN is still set in this shell; unset it.")


def add_commands(sub) -> None:
    p = sub.add_parser("login", help="sign in to a deployed OpenDORE API with a device code")
    api_help = f"`prod`, `qa` or the API's base URL (default: $CLAIMS_API, else prod, {PROD})"
    p.add_argument("--api", help=api_help)
    p.add_argument("--no-wait", action="store_true", help="print the link and code and return; finish with --continue")
    p.add_argument("--continue", dest="resume", action="store_true", help="finish a sign-in started with --no-wait")
    p.set_defaults(func=cmd_login)
    p = sub.add_parser("whoami", help="who this machine is signed in as")
    p.add_argument("--api", help=api_help)
    p.set_defaults(func=cmd_whoami)
    p = sub.add_parser("logout", help="revoke this machine's token and forget it")
    p.add_argument("--api", help=api_help)
    p.set_defaults(func=cmd_logout)
