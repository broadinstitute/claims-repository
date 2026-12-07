# Writing query templates

A query template is a bounded, declarative plan that people run with variables. They can change the variables, never the plan, so every query a collection offers is known, checked and documented before anyone runs it.

## Where templates live

Each query is one YAML file in the collection's `queries/` directory, listed in `collection.yaml`:

```yaml
queries:
  - queries/top-genes-with-sets.yaml
  - queries/gene-across-traits.yaml
  - queries/gene-set-across-traits.yaml
```

Queries are not part of what claims are minted from. Adding or editing a query changes no claim id. A results collection's queries are pinned by each release, so a changed query is served from the next release you publish. For an objects collection, register the changed definition again (`odore objects register --replace`).

## The fields

Every query template has five required fields:

| Field | What it is |
| --- | --- |
| `query` | The query's name: lower-case letters, digits, `.`, `_`, `-`. It is used in the URL. |
| `description` | One or two sentences. Shown in the query catalog and on the site. |
| `params` | The variables the query takes. |
| `plan` | The steps the query runs. |
| `example` | Variables for a runnable example. The catalog builds its sample requests from it. |

### params

Each parameter has a `type` (`string`, `number`, `integer` or `boolean`), and optionally `required`, `default`, `min`, `max` and `description`. A plan refers to a parameter as `$name`.

```yaml
params:
  trait:
    type: string
    required: true
    description: Trait as a KPN.TRAIT id or a legacy key such as IBD.
  priorMax:
    type: number
    description: Keep only genes whose prior is below this value. Omit for no filter.
  topGenes:
    type: integer
    default: 20
    min: 0
    max: 200
```

When a request runs, unknown variables, wrong types and values outside `min` and `max` are refused with 400. A missing variable takes its default; a missing required one is refused.

A parameter used as a value in the anchor's `dimensions` is a dimension parameter. You do not mark it: the catalog sees it in the plan, lists a sample of the values it takes, and links the full list at `/v1/collections/COLLECTION/dimensions/DIMENSION`. A parameter used as the anchor's `subject` is described in the catalog as matching the row's subject.

A condition whose variable is not set is dropped. That is how `priorMax` above is optional: leave it out and there is no prior filter.

## Plans for a results collection

A results plan is an anchor step, optionally followed by one join. (Plans support one anchor and one join for now.)

This is the `top-genes-with-sets` query of the PIGEAN collection:

```yaml
plan:
  - anchor:
      kind: gene_phenotype
      dimensions: {trait: $trait, library: $library}
      where: {prior: {lt: $priorMax}}
      order: {metric: combined, dir: desc}
      limit: $topGenes
  - join:
      as: sets
      via: member_of
      kind: gene_set_phenotype
      order: {metric: beta_uncorrected, dir: desc}
      limit_per_anchor: $setsPerGene
example:
  trait: IBD
  priorMax: 0.5
  topGenes: 20
  setsPerGene: 5
```

### anchor

| Key | Required | Meaning |
| --- | --- | --- |
| `kind` | yes | A row kind from `row_kinds` in `collection.yaml`. |
| `dimensions` | no | `{dimension: value}`. Keeps rows from datasets with these values. A value is usually a `$param`. |
| `subject` | no | Only rows about this subject: its value as the result file gives it (a gene symbol, a gene-set name) or its id. A string, a list of up to 100, or a `$param`. |
| `where` | no | Metric conditions, below. |
| `order` | yes | `{metric: NAME, dir: asc}` or `dir: desc`. Ties break by subject, ascending. |
| `limit` | yes | A number or a `$param`. |

The anchor filters, orders and limits its rows before any join runs.

### join

| Key | Required | Meaning |
| --- | --- | --- |
| `as` | yes | The name the joined rows appear under in each result row (`sets` above). |
| `via` | yes | An edge kind from `edge_kinds`. It must start at the anchor rows' subject entity. |
| `kind` | yes | The row kind to join. Its subject entity must be where the edge ends. |
| `where` | no | Metric conditions on the joined kind. |
| `order` | yes | As for the anchor, on the joined kind's metrics. |
| `limit_per_anchor` | yes | How many joined rows each anchor row keeps. |

### where

`where` maps a metric to one or more conditions: `lt`, `lte`, `gt`, `gte`, `eq`, `ne`. All conditions must hold.

```yaml
where: {combined: {gt: $minCombined}, prior: {lt: $priorMax}}
```

### No blending across kinds

Each step may filter and order only on its own row kind's metrics. A gene step cannot be ordered by a gene-set metric. This keeps scores from different kinds, or different methods, from ever being compared in one query.

### A query about one subject

`gene-across-traits` uses `subject` to follow one gene across every trait:

```yaml
query: gene-across-traits
description: >-
  The traits where a gene has the strongest PIGEAN support (combined score),
  each with the gene's strongest gene sets for that trait by marginal effect.
params:
  gene: {type: string, required: true, description: An HGNC gene symbol, e.g. FTO.}
  library: {type: string, default: mouse_msigdb, description: Gene-set library.}
  minCombined: {type: number, description: Keep traits where the gene's combined score is above this. Omit for no filter.}
  topTraits: {type: integer, default: 50, min: 0, max: 500}
  setsPerTrait: {type: integer, default: 3, min: 0, max: 50}
plan:
  - anchor:
      kind: gene_phenotype
      dimensions: {library: $library}
      subject: $gene
      where: {combined: {gt: $minCombined}}
      order: {metric: combined, dir: desc}
      limit: $topTraits
  - join:
      as: sets
      via: member_of
      kind: gene_set_phenotype
      order: {metric: beta_uncorrected, dir: desc}
      limit_per_anchor: $setsPerTrait
example:
  gene: FTO
  topTraits: 20
  setsPerTrait: 0
```

## Plans for an objects collection

An objects collection's queries read its current release's objects by class, using the `fields` and `links` its manifest declares for each class under `object_kinds`. They return the stored documents and serve no claims.

A plan is an anchor, then up to three steps. Each step starts from the anchor's objects and adds its results to each anchor row under its `as` name; steps do not chain.

- `anchor`: `class` (a DAPPER class from `object_kinds`), `where` on its fields, `order` (`{field: NAME, dir: asc}`), `limit`.
- `follow`: the objects that one of the anchor class's `links` names. Keys: `as`, `link`, and optionally `class`, `where`, `limit_per_anchor`.
- `referenced_by`: objects of `class` in the release whose `link` names the anchor. Keys: `as`, `class`, `link`, and optionally `where`, `order`, `limit_per_anchor`.

`where` conditions on fields are `eq`, `ne`, `lt`, `lte`, `gt`, `gte` and `contains`.

From the DisMech collection, where one template takes either of two optional parameters:

```yaml
query: gaps-by-disease
description: >-
  DisMech knowledge gaps about a disease, by name. Give the disease as the
  MONDO IRI gaps name, or part of its DisMech name, or both.
params:
  disease: {type: string, description: "The disease IRI, e.g. http://purl.obolibrary.org/obo/MONDO_0005010."}
  diseaseName: {type: string, description: "Part of the disease's DisMech name, any case, e.g. coronary."}
  first: {type: integer, default: 100, min: 1, max: 500}
plan:
  - anchor:
      class: KnowledgeGap
      where:
        disease: {eq: $disease}
        disease_name: {contains: $diseaseName}
      order: {field: name, dir: asc}
      limit: $first
example:
  diseaseName: coronary
```

And a `follow` step, from a gap to the Mechanisms it names:

```yaml
plan:
  - anchor:
      class: KnowledgeGap
      where: {id: {eq: $gap}}
      limit: 1
  - follow: {as: anchors, link: about, class: Mechanism}
```

## Check before you publish

```bash
odore collection validate "$HOME/src/my-collections/my-method"
```

Validation reads no data. For queries it checks:

- the file matches the schema (`query.schema.json` for results, `object-query.schema.json` for objects);
- every `$name` in the plan is declared in `params`;
- each step's kind or class, dimensions, metrics or fields, edges and links exist in the manifest;
- no step filters or orders on another kind's metric;
- a join's edge starts at the anchor's subject entity and ends at the joined kind's;
- the `example` binds: its names, types and ranges are valid.

The JSON schemas are in the repository at [api/collections](https://github.com/broadinstitute/claims-repository/tree/main/api/collections). After publishing, check your queries in the catalog ([Querying](/docs/querying)).
