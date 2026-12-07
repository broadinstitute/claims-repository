# Collection docs

> **Status (2026-12-06): built, not yet on QA.** Needs migration `014_organizations.sql`.

A collection can carry its own documentation: markdown pages that explain its results, how to query it, or how
an AI agent should use it. The pages belong to the collection, not to a release, so they can change without
republishing any data. The site shows them as tabs of the collection's page, at
`/collections/{collection}/docs/{page}`.

## Writing pages

List the pages in the collection's `collection.yaml`, in the order they should appear:

```yaml
docs:
  - {page: guide, title: PIGEAN results guide, path: docs/guide.md}
  - {page: agents, title: Using PIGEAN from an AI agent, path: docs/agents.md}
```

| Field | Rule |
| --- | --- |
| `page` | The page's name in its URL: `[a-z0-9][a-z0-9-]{0,63}`, each page once |
| `title` | 1 to 200 characters |
| `path` | A `.md` file inside the collection directory, UTF-8, at most 200 KB |

At most 50 pages. `docs` is not part of the manifest's minting section, so adding or editing pages changes no
claim id. It does change the manifest file, so the next release's manifest File differs; that is all.
`odore collection validate` reads and checks the pages.

The site renders the markdown with GitHub's extensions (tables, task lists, strikethrough) and **no raw HTML**.
Links may be `http(s)`, relative, or `#anchors`. Code blocks get a copy button. Three placeholders are replaced
when the page is shown:

| Placeholder | Becomes |
| --- | --- |
| `{{api}}` | The public API's base URL, e.g. `https://api-qa.hugeampkpnbi.org/api/opendore` |
| `{{collection}}` | The collection's key |
| `{{site}}` | The site's origin |

So a page can carry examples that work on whichever deployment shows it:

````markdown
```bash
curl -s "{{api}}/v1/collections/{{collection}}/queries"
```
````

## Pushing them

```text
odore collection docs $C --api qa            # sends every listed page; the set on the service is replaced
```

`odore objects register` and `odore release publish --api` send the pages too, after registering or recording
the release, when the manifest lists any. Pushing needs an `odore login` that may publish to the collection
([Organizations](organizations.md)), and the collection must already exist on the service (published or
registered): docs never create one. `--org` is checked against the collection's organization.

A push replaces the set: a page no longer listed is removed, and the order is the manifest's. A page whose title
and markdown are unchanged is reported `changed: false` and not stored again.

## API

| Route | Who | Answer |
| --- | --- | --- |
| `PUT /v1/publish/{collection}/docs` `{pages: [{page, title, markdown}]}` | a login that may publish to it | `{collection, pages: [{page, title, file_id, changed}]}` |
| `GET /v1/collections/{collection}/docs` | anyone | `{collection, pages: [{page, title, updated_at}]}`; an empty list when it has none |
| `GET /v1/collections/{collection}/docs/{page}` | anyone | `{collection, page, title, markdown, file_id, updated_at}`; 404 for an unknown page |

Both reads work for a collection with no closed release. They never show who pushed a page.

## Storage

Each page is stored as text (`collection_docs`: the current set) and as a content-addressed DAPPER **File**
(`file_id`, in `dapper_objects` and served at `/v1/objects/{file_id}`): filename `{page}.md`, `text/markdown`,
and the markdown's sha256 and size, with a description that names the collection, page and title. Every change
(added, changed, removed) is kept in `collection_doc_history`, with its markdown and who made it, and audited as
`collection_docs_pushed`.
