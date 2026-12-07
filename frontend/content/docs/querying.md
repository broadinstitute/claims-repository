# Querying

Every query OpenDORE answers is a collection's query template, run with variables over REST or GraphQL. This page shows how to find a query, fill its parameters, run it, and read the rows and claims it returns, using the `pigean` collection as the example.

No sign-in is needed to read. In the examples, `{{api}}` is the API's base URL.

## Find a query

The query catalog lists every query with what it takes and returns:

```bash
curl -s '{{api}}/v1/queries'
```

The answer has three members:

- `guide`: how to call a query and what a result looks like. It is the reference for the shapes on this page.
- `queries`: one entry per query, with its `collection`, `name`, `description`, `params`, `returns` (row kinds, metrics and what each means, joins, the claim keys it serves), the `plan`, `notes`, and a `run` block holding a GraphQL and a REST request that run as given.
- `collections`: each collection's row kinds, metrics, dimensions and edges, for writing your own questions.

To see one collection's queries only:

```bash
curl -s '{{api}}/v1/collections/pigean/queries'
```

The `run` block's example values come from the query template. Check its `notes`: when an example value is not in the current release, the note says so, and the example returns no rows.

## Look up parameter values

A parameter that names a dataset dimension (such as pigean's `trait` and `library`) lists a sample of its values in the catalog, with a link to all of them. Search them by value or label:

```bash
curl -s '{{api}}/v1/collections/pigean/dimensions/trait?search=bowel'
```

Shortened answer (it also names the `release`):

```json
{"collection": "pigean", "dimension": "trait", "count": 1,
 "values": [{"value": "KPN.TRAIT:0000505", "label": "Inflammatory bowel disease (IBD)", "datasets": 1}],
 "truncated": false}
```

```bash
curl -s '{{api}}/v1/collections/pigean/dimensions/library'
```

`first` limits how many values come back. Pass the `value` you find here as the variable.

## Run a query over REST

`POST {{api}}/v1/collections/COLLECTION/queries/QUERY:run` takes a JSON body:

| Member | Meaning |
| --- | --- |
| `variables` | The query's parameters. Omitted ones take their default. Unknown names, wrong types and out-of-range values are refused with 400. |
| `claims` | Which claim keys to serve with each row. Omit it to serve all of them; `[]` returns rows only; `["measurement"]` serves just that one. |
| `release` | A version or release id. Omit it for the current release. |

The top genes for inflammatory bowel disease, each with its two strongest gene sets, rows only:

```bash
curl -s -X POST '{{api}}/v1/collections/pigean/queries/top-genes-with-sets:run' \
  -H 'Content-Type: application/json' \
  -d '{"variables": {"trait": "KPN.TRAIT:0000505", "library": "cfde-inc-v2", "topGenes": 5, "setsPerGene": 2}, "claims": []}'
```

To get the claims that state each row's numbers, with ids to cite, change `"claims": []` to `"claims": ["measurement"]`, or leave `claims` out for every claim key.

Serving a claim records that the repository asserted it. The first time a claim is served, it is minted and stored; later serves are counted. A claim's id depends only on its row, the file's bytes and its template, so it is the same whenever it is first served.

A query that may take longer than a minute can run as a job: add `?async=true` to the URL. The answer is 202 with a job; poll `GET {{api}}/v1/jobs/JOB_ID` and read the response from `GET {{api}}/v1/jobs/JOB_ID/result`.

## Run a query over GraphQL

The GraphQL endpoint is `POST {{api}}/v1/graphql`. `runQuery` runs a query template and returns the same JSON as REST:

```graphql
query Run($variables: JSON) {
  runQuery(collection: "pigean", query: "top-genes-with-sets", variables: $variables, claims: [])
}
```

```bash
curl -s -X POST '{{api}}/v1/graphql' -H 'Content-Type: application/json' \
  -d '{"query": "query Run($variables: JSON) { runQuery(collection: \"pigean\", query: \"top-genes-with-sets\", variables: $variables, claims: []) }", "variables": {"variables": {"trait": "KPN.TRAIT:0000505", "library": "cfde-inc-v2", "topGenes": 5, "setsPerGene": 2}}}'
```

Other read fields:

| Field | Returns |
| --- | --- |
| `queries(collection, release)` | The query catalog, as `GET /v1/queries`. |
| `collectionQueries(collection, release)` | One collection's catalog entries. |
| `dimensionValues(collection, dimension, search, first, release)` | A dimension's values, as the REST lookup. |
| `collections` | Every collection with its current release. |
| `collection(id, release, datasetsFirst, datasetsOffset)` | One collection described from its release manifest. |
| `rows(...)` | Your own question over one row kind, below. |
| `claim(id)`, `proposition(id)` | A claim envelope, or a proposition with every claim that assesses it. These serve claims. |
| `dapperObject(id)` | Any stored DAPPER document, verbatim. |
| `identifierResolution` | The canonical id form and DAPPER's own prefixes. |

### Ask your own question with rows

For a question no template asks, `rows` reads one row kind of a collection, filtered by dimension values, subject and metric conditions, ordered by one of that kind's metrics, at most 500 rows. `joined` follows edges from each row (at most 50 per row).

```bash
curl -s -X POST '{{api}}/v1/graphql' -H 'Content-Type: application/json' \
  -d '{"query": "{ rows(collection: \"pigean\", kind: \"gene_phenotype\", dimensions: [{name: \"trait\", value: \"KPN.TRAIT:0000505\"}, {name: \"library\", value: \"cfde-inc-v2\"}], where: [{metric: \"prior\", lt: 0.5}], orderBy: {metric: \"combined\", dir: DESC}, first: 3) { warnings rows { subject { id value } metric(name: \"combined\") claimKeys joined(via: \"member_of\", kind: \"gene_set_phenotype\", orderBy: {metric: \"beta_uncorrected\"}, first: 2) { row { subject { value } metric(name: \"beta_uncorrected\") } } } } }"}'
```

A condition or an order must use a metric of the kind it applies to: scores of different kinds are never compared. Selecting `claim(key: ...)` on a row serves that claim, as a template does. An empty result comes with a `warnings` entry saying why.

## What a result contains

A REST or `runQuery` result has `collection`, `release` (`{id, version}`), `query`, `variables` (as bound, defaults filled), `rows` and `warnings`. One row of the query above, shortened:

```json
{
  "kind": "gene_phenotype",
  "dataset": {"id": "dapper:Dataset.meHbixAMKa2HFuycV5JMKw0oarx3FcWG",
              "dimensions": {"library": "cfde-inc-v2", "trait": "KPN.TRAIT:0000505"}},
  "subject": {"id": "hgnc.symbol:CXCR2", "value": "CXCR2", "label": "CXCR2"},
  "object": {"id": "KPN.TRAIT:0000505", "label": "Inflammatory bowel disease (IBD)"},
  "metrics": {"combined": 10.5, "log_bf": 4.97, "prior": 5.5},
  "columns": {"trait_group": "portal"},
  "sets": [
    {"edge": {"kind": "member_of", "from": {"id": "hgnc.symbol:CXCR2", "value": "CXCR2"},
              "to": {"id": "dapper:GeneSet.JXUOzQ5d_p9Ll9mFZpVMGGyG896gfovO", "value": "LINCS_L1000__..._up"}},
     "row": {"kind": "gene_set_phenotype", "metrics": {"beta": 0.0863, "beta_uncorrected": 0.244}}}
  ]
}
```

- `subject.id` is the canonical identifier; `subject.value` is the value as the result file gives it.
- `metrics` are the row kind's metrics. The catalog's `returns.rows.metrics` says what each means, its scale and which direction is better.
- `columns` are extra columns the collection keeps.
- Each join (here `sets`) is a list of `{edge, row}`; the joined row has the same shape as an anchor row.
- `claims`, when served, maps each claim key to a claim envelope.

A claim envelope holds:

| Member | Meaning |
| --- | --- |
| `id` | The `dapper:Claim` id. |
| `resolverUrl` | A URL that returns the claim document. |
| `claim`, `proposition` | The DAPPER Claim and Proposition documents. |
| `triple` | `{subject, predicate, object}`. |
| `scores` | `[{metric, value, scoreKind, interpretation}]`. |
| `evidence` | `[{item, valueLocators}]`; for measurements, the exact bytes of each number in its result file. |
| `timesDeposited`, `firstDepositedAt`, `lastDepositedAt` | How often, and when, the repository asserted the claim. |
| `provenanceRefs` | Where the claim came from: `derivedFromFiles`, `geneSetRefs`, `resolveVia`, `resolution`. |

An objects collection's queries return stored documents instead: each row has `class`, `id`, `fields` and `object`, and serves no claims.

## Read objects directly

These are plain reads; they never mint a claim.

Search stored objects. `q` matches the start of words in the statement, name or description; `class_name` keeps one class:

```bash
curl -s '{{api}}/v1/objects/search?q=litaf%20bowel&class_name=Claim&limit=5'
```

Read one object by id. This takes the first search result's id and fetches it:

```bash
ID=$(curl -s '{{api}}/v1/objects/search?q=litaf%20bowel&class_name=Claim&limit=1' | python3 -c 'import json,sys; print(json.load(sys.stdin)["objects"][0]["id"])')
curl -s "{{api}}/v1/objects/$ID"
```

The answer is the stored document plus `collections` (the collection releases holding it) and `links` (a URL for each identifier it names, from those collections' prefixes; see [Prefixes](/docs/prefixes)).

Other object reads:

```bash
ID=$(curl -s '{{api}}/v1/objects/search?q=litaf%20bowel&class_name=Claim&limit=1' | python3 -c 'import json,sys; print(json.load(sys.stdin)["objects"][0]["id"])')
curl -s "{{api}}/v1/objects/$ID/lineage?depth=2"
curl -s '{{api}}/v1/objects?class_name=Proposition&limit=5'
curl -s -X POST '{{api}}/v1/objects:batchGet' -H 'Content-Type: application/json' -d "{\"ids\": [\"$ID\"]}"
```

- `lineage` follows what the object references, to `depth` 1 to 3, and what references it.
- `GET /v1/objects` lists stored objects, optionally of one `class_name`, a page at a time (`limit`, `offset`).
- On `/v1/objects/search`, `references=ID` finds objects whose document points at that id, and `match=slot:value` (repeatable) matches a top-level string slot exactly.
- `objects:batchGet` returns up to 500 objects by id, with `missing` for ids not stored.

A claim the data implies but nothing has served yet is not stored, so these reads answer 404 or `missing` for it until a query serves it.

## Collection descriptions

```bash
curl -s '{{api}}/v1/collections'
curl -s '{{api}}/v1/collections/pigean'
```

A collection's description lists its releases, datasets with their dimension values, row and edge kinds, metrics with their meaning, tier rules, templates, queries and prefixes.

For the design behind queries, see [Collections](https://github.com/broadinstitute/claims-repository/blob/main/docs/collections.md) and [Inputs and outputs](https://github.com/broadinstitute/claims-repository/blob/main/docs/inputs-and-outputs.md). To write queries for your own collection, see [Writing query templates](/docs/query-templates).
