"""A collection's docs: markdown pages that belong to the collection, not to a release (docs/collection-docs.md).

A collection directory lists its pages in collection.yaml (`docs: [{page, title, path}]`, not part of the minting
section, so no claim id depends on them). `odore collection docs` sends them, and so do `odore objects register`
and `odore release publish --api` when the manifest lists any:

    PUT /v1/publish/{collection}/docs      {pages: [{page, title, markdown}]}   an odore login (service/orgs.py)
    GET /v1/collections/{collection}/docs                                      public: the pages, in order
    GET /v1/collections/{collection}/docs/{page}                               public: one page's markdown

A PUT replaces the set: pages it leaves out are removed, the order is the list's. Each page is stored as text
(collection_docs) and as a content-addressed DAPPER File (dapper_objects) whose sha256 is the markdown's; every
change (added, changed, removed) is kept in collection_doc_history with who made it. Public routes never show who.
Limits: MAX_PAGES pages, MAX_PAGE_BYTES of UTF-8 markdown each.

The site renders the markdown without raw HTML and replaces `{{api}}`, `{{collection}}` and `{{site}}`.
"""
from __future__ import annotations

import hashlib
import re

from fastapi import APIRouter, HTTPException
from starlette.concurrency import run_in_threadpool

from . import db, device_login, orgs
from .collections import identity as idn

PAGE_RE = re.compile(r"[a-z0-9][a-z0-9-]{0,63}\Z")
MAX_PAGES = 50
MAX_PAGE_BYTES = 200_000
MAX_TITLE = 200


class DocsError(ValueError):
    """A docs push the service refuses (400)."""


def _now() -> str:
    return device_login._fmt(device_login._now())


def page_file(collection: str, page: str, title: str, markdown: str) -> dict:
    """The page's DAPPER File: its id is the address of its name, description, type, sha256 and size."""
    data = markdown.encode("utf-8")
    return idn.mint("File", {
        "filename": f"{page}.md",
        "description": f"{collection} documentation page {page}: {title}",
        "mime_type": "text/markdown",
        "sha256": hashlib.sha256(data).hexdigest(),
        "size_in_bytes": len(data),
        "location": f"/v1/collections/{collection}/docs/{page}",
    })


def check_pages(pages) -> list[dict]:
    """The pages a push sends, checked: [{page, title, markdown}], at most MAX_PAGES, each page once."""
    if not isinstance(pages, list) or len(pages) > MAX_PAGES:
        raise DocsError(f"send {{pages: [{{page, title, markdown}}]}}, at most {MAX_PAGES} pages")
    out, seen = [], set()
    for i, p in enumerate(pages):
        if not isinstance(p, dict) or set(p) - {"page", "title", "markdown"}:
            raise DocsError(f"pages[{i}] is {{page, title, markdown}}")
        page, title, markdown = p.get("page"), p.get("title"), p.get("markdown")
        if not isinstance(page, str) or not PAGE_RE.match(page):
            raise DocsError(f"pages[{i}].page must match {PAGE_RE.pattern[:-2]} (lower-case letters, digits, '-')")
        if page in seen:
            raise DocsError(f"page {page!r} is sent twice")
        seen.add(page)
        if not isinstance(title, str) or not title.strip() or len(title) > MAX_TITLE or not title.isprintable():
            raise DocsError(f"{page}: the title is 1-{MAX_TITLE} printable characters")
        if not isinstance(markdown, str) or "\x00" in markdown:
            raise DocsError(f"{page}: markdown is text")
        try:
            size = len(markdown.encode("utf-8"))
        except UnicodeEncodeError:
            raise DocsError(f"{page}: markdown is not valid text")
        if size > MAX_PAGE_BYTES:
            raise DocsError(f"{page}: {size:,} bytes of markdown; a page is at most {MAX_PAGE_BYTES:,}")
        out.append({"page": page, "title": title.strip(), "markdown": markdown})
    return out


def push(con, collection: str, pages: list[dict], email: str | None) -> dict:
    """Replace the collection's pages with these (check_pages first). No commit: run it in a transaction."""
    from .collections.publish import _store_objects

    now = _now()
    current = {r["page"]: dict(r) for r in con.execute(
        f"SELECT page, position, title, sha256, file_id FROM collection_docs WHERE collection_key = ?"
        f"{con.dialect.lock_update}", (collection,))}
    out, files = [], {}
    for position, p in enumerate(pages):
        f = page_file(collection, p["page"], p["title"], p["markdown"])
        before = current.get(p["page"])
        changed = before is None or before["title"] != p["title"] or before["sha256"] != f["sha256"]
        if changed:
            files[f["id"]] = ("File", f)
            kind = "added" if before is None else "changed"
            con.execute("INSERT INTO collection_doc_history (collection_key, page, change_kind, title, markdown, sha256, "
                        "file_id, changed_at, changed_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (collection, p["page"], kind, p["title"], p["markdown"], f["sha256"], f["id"], now, email))
            if before is None:
                con.execute("INSERT INTO collection_docs (collection_key, page, position, title, markdown, sha256, "
                            "file_id, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                            (collection, p["page"], position, p["title"], p["markdown"], f["sha256"], f["id"], now,
                             email))
            else:
                con.execute("UPDATE collection_docs SET position = ?, title = ?, markdown = ?, sha256 = ?, file_id = ?, "
                            "updated_at = ?, updated_by = ? WHERE collection_key = ? AND page = ?",
                            (position, p["title"], p["markdown"], f["sha256"], f["id"], now, email, collection,
                             p["page"]))
        elif before["position"] != position:
            con.execute("UPDATE collection_docs SET position = ? WHERE collection_key = ? AND page = ?",
                        (position, collection, p["page"]))
        out.append({"page": p["page"], "title": p["title"], "file_id": f["id"], "changed": changed})
    sent = {p["page"] for p in pages}
    for page, before in current.items():
        if page not in sent:
            con.execute("DELETE FROM collection_docs WHERE collection_key = ? AND page = ?", (collection, page))
            con.execute("INSERT INTO collection_doc_history (collection_key, page, change_kind, title, markdown, sha256, "
                        "file_id, changed_at, changed_by) VALUES (?, ?, 'removed', ?, NULL, ?, ?, ?, ?)",
                        (collection, page, before["title"], before["sha256"], before["file_id"], now, email))
    if files:
        _store_objects(con, files)
    removed = sorted(set(current) - sent)
    if files or removed:
        device_login._audit(con, "collection_docs_pushed", email,
                            f"{collection}: {len(pages)} page(s), {len(files)} changed, {len(removed)} removed")
    return {"collection": collection, "pages": out}


def pages(con, collection: str) -> list[dict]:
    return [{"page": r["page"], "title": r["title"], "updated_at": device_login.iso(r["updated_at"])}
            for r in con.execute("SELECT page, title, updated_at FROM collection_docs WHERE collection_key = ? "
                                 "ORDER BY position, page", (collection,))]


def page(con, collection: str, name: str) -> dict | None:
    r = con.execute("SELECT page, title, markdown, file_id, updated_at FROM collection_docs WHERE collection_key = ? "
                    "AND page = ?", (collection, name)).fetchone()
    if r is None:
        return None
    return {"collection": collection, "page": r["page"], "title": r["title"], "markdown": r["markdown"],
            "file_id": r["file_id"], "updated_at": device_login.iso(r["updated_at"])}


# --- public routes ------------------------------------------------------------------------------------------

router = APIRouter(prefix="/v1/collections", tags=["Collections"])


def _read(fn, *args):
    con = db.connect()
    try:
        exists, _ = orgs.collection_org(con, args[0])
        if not exists:
            raise HTTPException(status_code=404, detail=f"no collection {args[0]!r}")
        return fn(con, *args)
    finally:
        con.close()


@router.get("/{collection}/docs")
async def list_docs(collection: str):
    """The collection's docs pages, in order: [{page, title, updated_at}] (empty when it has none)."""
    found = await run_in_threadpool(_read, pages, collection)
    return {"collection": collection, "pages": found}


@router.get("/{collection}/docs/{name}")
async def get_doc(collection: str, name: str):
    """One docs page: its title and markdown, and its DAPPER File id."""
    found = await run_in_threadpool(_read, page, collection, name)
    if found is None:
        raise HTTPException(status_code=404, detail=f"{collection} has no docs page {name!r}")
    return found
