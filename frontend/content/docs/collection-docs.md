# Collection docs

A collection can carry its own pages of documentation: a guide to its results, how to query it, how to use it from an AI agent. You write them as markdown files in the collection's directory, list them in `collection.yaml`, and push them with the CLI.

> New: needs the current CLI and API. Collection docs, `odore collection docs` and the docs routes below arrive with this change.

## List the pages in collection.yaml

Add a `docs` list to the collection's `collection.yaml`. Each entry names a page key, a title and the markdown file's path inside the collection directory:

```yaml
docs:
  - {page: guide, title: PIGEAN results guide, path: docs/guide.md}
  - {page: agents, title: Using PIGEAN from an AI agent, path: docs/agents.md}
```

- `page` is the page's key in its URL: lower-case letters, digits and `-`, starting with a letter or digit, at most 64 characters.
- `title` is shown in the collection's Docs tab.
- The pages appear in the order of the list.
- A collection has at most 50 pages. Each is a UTF-8 markdown file inside the collection directory, at most 200,000 bytes, with a title of at most 200 characters.

`docs` is not part of the manifest's minting section, so adding or editing pages changes no claim id ([Writing claim templates](/docs/claim-templates)). It works the same for results and objects collections.

## Write a page

Pages are GitHub-flavoured markdown. The site renders them with the same rules as these docs:

- Start with one `#` heading, then a short paragraph saying what the page is for. Use `##` and `###` below that.
- Tables, lists and fenced code blocks work. Give each code block a language (`bash`, `json`, `graphql`, `yaml`); every block gets a copy button, so make each one runnable as it stands.
- Raw HTML is not rendered. It is dropped.
- Links may be `https://` or `http://` URLs, site paths such as `/docs/querying` or `/collections/pigean`, or `#anchors` to headings on the same page. Other links are not rendered as links.

### Placeholders

The site replaces three placeholders when it renders a page, in text and in code blocks:

| Placeholder | Replaced with |
| --- | --- |
| `\{{api}}` | The public API's base URL. |
| `\{{collection}}` | The collection's key. |
| `\{{site}}` | The site's origin. |

Use them instead of hard-coded hosts, so the same page works on every deployment and keeps working if the collection is copied under another key. A page might hold:

````markdown
# Querying this collection

List this collection's queries, with their parameters and example requests:

```bash
curl -s '\{{api}}/v1/collections/\{{collection}}/queries'
```

The query tab at \{{site}}/collections/\{{collection}} builds the same requests for you.
````

## Push the pages

```bash
odore collection docs "$HOME/src/my-collections/my-method" --api {{api}}
```

This reads `docs:` from the directory's `collection.yaml` and sends every listed page. You must be signed in (`odore login`) and be a member of the collection's organization ([Organizations](/docs/organizations)). The collection must already exist: push docs on their own only after `odore objects register`, or after you have started publishing its first release. `--org KEY`, if given, must name the collection's organization.

The pages are also sent, with no extra command, by:

- `odore objects register DIR --api URL`;
- `odore release publish DIR V --api URL --index-to ...`;

when the manifest lists any.

A push replaces the collection's whole set of pages: a page you remove from `docs:` is removed from the site, and the order follows the list. Each page in the answer says whether it `changed`.

## Docs are versioned apart from releases

Docs belong to the collection, not to a release. You can fix a typo or add a page without publishing new data, and a new release does not change the docs.

Each page is stored as a content-addressed DAPPER File holding its markdown, so every version of a page has its own id. Earlier versions are kept.

## Where they show up

Each page is at `{{site}}/collections/KEY/docs/PAGE`. The PIGEAN guide, for example, is [/collections/pigean/docs/guide](/collections/pigean/docs/guide).

Docs work for collections whose only releases are still open, so you can write the guide before the first release closes.

## The API

The CLI calls `PUT {{api}}/v1/publish/COLLECTION/docs` with your login token. The body is `{pages: [{page, title, markdown}]}`. The answer is `{collection, pages: [{page, title, file_id, changed}]}`.

Anyone can read the pages:

```bash
curl -s '{{api}}/v1/collections/pigean/docs'
```

```bash
curl -s '{{api}}/v1/collections/pigean/docs/guide'
```

The first answers `{collection, pages: [{page, title, updated_at}]}`, an empty list when there are none. The second answers `{collection, page, title, markdown, file_id, updated_at}`, or 404 for an unknown page. The public routes never show who pushed a page.

Related: [The odore CLI](/docs/cli), [Writing query templates](/docs/query-templates).
