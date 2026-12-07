"""odore collection docs: push a collection's markdown pages to a deployed service (docs/collection-docs.md).

    odore collection docs <collection dir> --api qa [--org KEY]

The pages are the ones collection.yaml lists under `docs:` ({page, title, path}), sent in that order; the set on the
service is replaced (a page no longer listed is removed). `odore objects register` and `odore release publish
--api` send them too when the manifest lists any. Needs `odore login`, as a member of the collection's
organization (docs/organizations.md).
"""
from __future__ import annotations

import gzip
import json
import sys
import urllib.error
import urllib.parse
import urllib.request

from . import auth


def pages(col) -> list[dict]:
    """[{page, title, markdown}] of the collection's docs, read and checked here."""
    from service.collections.manifest import ManifestError, doc_pages

    try:
        return doc_pages(col)
    except ManifestError as exc:
        sys.exit(f"odore: {exc}")


def send(api: str, token: str, col, org: str | None = None, sent: list[dict] | None = None) -> dict:
    """PUT the pages; the service's answer {collection, pages: [{page, title, file_id, changed}]}. Exits with the
    service's message when it refuses."""
    body = {"pages": pages(col) if sent is None else sent}
    if org:
        body["organization"] = org
    url = f"{api}/v1/publish/{urllib.parse.quote(col.key, safe='')}/docs"
    request = urllib.request.Request(url, data=gzip.compress(json.dumps(body).encode()), method="PUT", headers={
        "Authorization": f"Bearer {token}", "Content-Type": "application/json", "Content-Encoding": "gzip",
        "Accept": "application/json", "User-Agent": auth.CLIENT})
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            return json.loads(response.read() or b"{}")
    except urllib.error.HTTPError as exc:
        try:
            detail = json.loads(exc.read() or b"{}").get("detail")
        except (ValueError, AttributeError):
            detail = None
        if exc.code == 401:
            sys.exit(f"odore: the token for {api} is expired or revoked. Run `odore login --api {api}`.")
        sys.exit(f"odore: {api} refused the docs of {col.key} ({exc.code}): {detail or exc.reason}")
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        sys.exit(f"odore: cannot reach {api}: {getattr(exc, 'reason', exc)}")


def report(answer: dict) -> None:
    changed = [p["page"] for p in answer.get("pages", []) if p.get("changed")]
    print(f"docs         {answer.get('collection')}: {len(answer.get('pages', []))} page(s), "
          f"{len(changed)} changed{(': ' + ', '.join(changed)) if changed else ''}", flush=True)


def send_if_listed(api: str, token: str, col, org: str | None = None) -> None:
    """After a register or a publish: send the docs when the manifest lists any."""
    if col.doc.get("docs"):
        report(send(api, token, col, org))


def cmd_collection_docs(args) -> None:
    from service.collections.manifest import ManifestError, load_collection

    try:
        col = load_collection(args.collection)
    except ManifestError as exc:
        sys.exit(f"invalid: {exc}")
    sent = pages(col)
    if not sent:
        print(f"note         {col.key} lists no docs pages (collection.yaml `docs:`); sending none removes any the "
              "service has", flush=True)
    api = auth.api_base(auth.QA if args.api == "qa" else args.api)
    token = auth.token_for(api)
    if not token:
        sys.exit(f"odore: not signed in to {api}. Run `odore login --api {api}` first.")
    report(send(api, token, col, args.org, sent))
