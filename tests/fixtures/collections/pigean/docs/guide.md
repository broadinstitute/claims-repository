# PIGEAN results guide

This collection provides programmatic access to PIGEAN gene–trait and gene-set–trait association results, including score definitions and references to the source data.

> **Beta.** This release contains PIGEAN results only. The underlying model is intended to accommodate other analysis methods, and interfaces and annotations may change during the beta.

Results are represented as **claims**: statements linked to scores, analysis context and evidence. The purpose is to let researchers and software, including AI agents, retrieve and cite results without losing those definitions or their provenance.

## What PIGEAN measures

PIGEAN is a statistical method for prioritizing genes and gene sets associated with a disease or trait.

A **trait** is a disease or a measured characteristic, such as type 2 diabetes or cholesterol levels. A **gene set** is a group of genes with a shared annotation, such as a biological pathway or a phenotype observed in a model organism.

- **Direct genetic evidence** comes from genome-wide association studies (GWAS), which look for genetic variants associated with a trait. PIGEAN uses signals near a gene.
- **Indirect gene-set evidence** is contributed by the gene sets a gene belongs to. It can help prioritize genes with limited direct genetic support.

PIGEAN combines these sources into gene–trait scores and also estimates associations between gene sets and traits.

For example, TCF7L2 and type 2 diabetes, from release 2026.11.2 with the mouse_msigdb gene-set library (source-reported values):

| Score | Value | Meaning |
| --- | --- | --- |
| Combined support | 10.9 | Overall association score |
| Direct support | 5.2 | Genetic association evidence |
| Indirect support | 5.73 | Gene-set evidence |

Association scores do not establish the effect or direction of a therapeutic intervention.

The [A2F portal](https://a2f.hugeamp.org) displays PIGEAN results by gene. See also the [PIGEAN method overview](https://cfdeknowledge.org/r/kc_gene_set_browser_source?model=cfde&source=gene_set_list_msigdb_nohp).

## Claims and annotations

The REST and GraphQL APIs return both the numerical results and structured annotations. For a PIGEAN gene–trait result, these include:

| Record | Contents |
| --- | --- |
| Statement | The association being assessed, with identifiers for the gene and trait. |
| Scores | Direct, indirect and combined support, each with a metric name, scale and interpretation. |
| Analysis context | The method, dataset and gene-set library. The query response also identifies the collection release. |
| Evidence | References to source files and locators for the reported values within them. |
| Claim identifier | A content-derived ID and a URL for retrieving the claim. |

"Self-annotating" means that declared templates attach these definitions and evidence references to source results. The annotations describe the analysis; they do not add new biological inferences.

A claim is generated when a query first returns its result and is stored from then on, so its ID and resolver URL work for anyone you share them with. Take claim IDs from query responses; an ID is not resolvable before its result has been returned. A machine-readable query catalog describes the available queries, parameters and metrics so software can inspect them before requesting results.

## DAPPER and the repository

[DAPPER](https://broadinstitute.github.io/dapper/) is the data model used to represent claims, scores, evidence and provenance: the record of where a result came from and how it was produced. PIGEAN produces the analysis results; DAPPER describes them; the repository makes those records queryable.

DAPPER identifiers are computed from the fields that define a record's identity. Those fields determine whether two records have the same ID. Retaining the claim ID, collection release and query parameters distinguishes a retrieved result from subsequent revisions.

| Term | Meaning |
| --- | --- |
| Collection | A named group of results, with its data, claim templates and queries. The collection used here is `{{collection}}`. |
| Release | A version of that collection. Keep the returned release ID and version with imported results. |
| Proposition | The statement being assessed, such as an association between a gene and a trait. |
| Claim | A particular assessment of that statement, linked to its scores, method and evidence. Generated from a result row the first time a query returns it; its ID resolves from then on. |
| Provenance | The record of where a result came from and how it was produced. |
| Value locator | A reference to the exact serialized value within a source file, including its byte position. |

## Design principles

- **Traceable evidence.** Measurements link to source files and value locators, so a reported value can be checked against its source.
- **Content-derived identifiers.** Claim IDs depend on the fields defining their identity. The same identified content keeps its ID; revisions to those fields produce a different one.
- **Claims generated on request.** A claim is generated from its result row when a query first returns it, then stored; its ID resolves from then on. Nothing is generated in advance, so a revised template takes effect without reprocessing every result.
- **A discoverable interface.** Collections describe their results, claim templates and queries through a common interface, and the query catalog declares the supported questions, parameters, defaults and examples.
- **Explicit score definitions.** Metrics retain their method-specific scales and interpretations. Evidence tiers describe a named rule, not the probability that a claim is true.
- **Identifiers and aliases.** Genes and traits retain identifiers, with aliases and ontology mappings where available. Unmapped source names are not silently equated with other concepts.

## Reusing results

When importing results into a target-discovery platform or another analysis:

- Map gene and trait identifiers to your system's entities. The [Knowledge Portal Network (KPN) trait registry](https://broadinstitute.github.io/kpn-data-models/) supplies definitions and ontology mappings where available; some traits retain source names.
- Retain metric definitions, the claim ID and resolver URL, dataset dimensions, collection release, query parameters and any warnings.
- Keep the original response. Specify the returned release ID or version when repeating a query against the same release.
- Use the claim's evidence references to inspect its source. File records contain checksums; value locators identify the reported numbers' positions within those files.

The same records can accompany an AI agent's answer: claim IDs identify the cited assessments, and the release and parameters record what was queried. The [AI agent guide](/collections/{{collection}}/docs/agents) has a prompt to start from.

## Query examples

The following example retrieves genes ranked by PIGEAN combined support for type 2 diabetes, with associated gene sets. The commands use the API at `{{api}}`; you can open the catalog in a browser or run them in a terminal. The [Query tab](/collections/{{collection}}/query) lists every query of this collection with runnable examples.

### 1. List the available queries

The catalog lists the queries this deployment supports, their parameters, defaults, score definitions and example requests.

```bash
curl '{{api}}/v1/collections/{{collection}}/queries'
```

### 2. Look up the trait

Searching for T2D returns several related traits. Choose `KPN.TRAIT:0000398` for type 2 diabetes. The alias `T2D` is also accepted. Type 2 diabetes adjusted for body mass index is a separate trait, `T2DadjBMI`.

```bash
curl '{{api}}/v1/collections/{{collection}}/dimensions/trait?search=T2D'
```

### 3. Retrieve results and claims

Request five genes ranked by combined support, with up to three associated gene sets per gene. This asks for every claim the results carry (listed below); leaving out `claims` returns the same. The response also identifies the collection release used.

```bash
curl -X POST '{{api}}/v1/collections/{{collection}}/queries/top-genes-with-sets:run' \
  -H 'Content-Type: application/json' \
  -d '{
    "variables": {
      "trait": "KPN.TRAIT:0000398",
      "library": "mouse_msigdb",
      "topGenes": 5,
      "setsPerGene": 3
    },
    "claims": ["measurement", "tier-combined", "tier-direct", "tier-indirect",
               "tier-joint", "tier-marginal", "roster"]
  }'
```

### Response and score definitions

The example above returns TCF7L2 among its rows (release 2026.11.2, `mouse_msigdb` library). The numbers below are reported source values; the current release may differ.

```json
{
  "subject": { "id": "HGNC.SYMBOL:TCF7L2", "value": "TCF7L2" },
  "object": { "id": "KPN.TRAIT:0000398", "label": "Type 2 diabetes (T2D)" },
  "metrics": { "combined": 10.9, "log_bf": 5.2, "prior": 5.73 },
  "claims": {
    "measurement": {
      "id": "dapper:Claim.BaMUWCeSQpLVWbYSI1FcKiAAjfC1K5t2",
      "resolverUrl": "{{api}}/v1/objects/dapper:Claim.BaMUWCeSQpLVWbYSI1FcKiAAjfC1K5t2"
    },
    "tier-combined": { "id": "dapper:Claim.yBVEz1OdMGE4f3duBUNLzs4suVziwA7a" },
    "tier-direct": { "id": "dapper:Claim.T8ox4qVmTtZHhTgFT74GNnhE1Fj1RwNu" },
    "tier-indirect": { "id": "dapper:Claim.-JuFBKptdwGgTibyYmrVSjyUdorUHM0U" }
  }
}
```

This excerpt omits the full claim envelopes and the associated gene sets. In the full response each claim also includes its statement, scores with their interpretations, evidence and source references. Joined gene-set results appear under `sets`, each with its own claims and the roster claim on its edge.

### The claims each result carries

A measurement claim states the reported numbers, with evidence pointing to each one in its source file. A tier claim reads one score against a named rule and states the tier it falls in; it adds no data beyond the score and the rule, and the rule is the collection's, not a probability. The statements below are TCF7L2's for type 2 diabetes, and those of mp_polyphagia, one of its gene sets.

| Claim key | For | What it states |
| --- | --- | --- |
| `measurement` | gene | PIGEAN assessed the association of TCF7L2 with type 2 diabetes (combined 10.9; log BF 5.2; prior 5.73). |
| `tier-combined` | gene | TCF7L2 is relevant to type 2 diabetes with very strong evidence, because its combined score is 10.9. |
| `tier-direct` | gene | … genetically relevant … with very strong evidence, because its direct (log Bayes factor) score is 5.2. |
| `tier-indirect` | gene | … functionally relevant … with very strong evidence, because its indirect (gene-set prior) score is 5.73. |
| `measurement` | gene set | PIGEAN assessed the association of gene set mp_polyphagia with type 2 diabetes (beta 3.06e-05; beta_uncorrected 2.25). |
| `tier-joint` | gene set | mp_polyphagia is relevant to type 2 diabetes with not significant evidence, because its joint effect (beta) is 3.06e-05. |
| `tier-marginal` | gene set | … with extremely significant evidence, because its marginal effect (beta_uncorrected) is 2.25. |
| `roster` | gene set membership | The mouse_msigdb library defines the membership of mp_polyphagia: 76 genes. |

Gene tiers: very strong at 3 or more, strongly suggestive at 2 or more, nominally significant at 1 or more, otherwise not significant. Gene-set tiers: extremely significant at 1 or more, strongly significant at 0.1 or more, significant at 0.01 or more, otherwise not significant.

| Metric | How to read it |
| --- | --- |
| `combined` | Combined gene–trait support, on a log posterior odds scale. The query uses it to rank genes; higher means stronger support under PIGEAN. |
| `log_bf` | Direct genetic support, on a log Bayes factor scale. Keep it separate from evidence contributed by gene sets. |
| `prior` | Indirect support from gene-set membership, on a log prior odds scale. It can be negative. |
| `beta` | For a gene set: the effect estimated jointly with other selected gene sets. |
| `beta_uncorrected` | For a gene set: its marginal effect, without adjustment for the other gene sets. |

These are method-specific, log-scale quantities, not probabilities. [Inspect the example's full claim]({{api}}/v1/objects/dapper:Claim.BaMUWCeSQpLVWbYSI1FcKiAAjfC1K5t2).

### Repeat the example against a named release

Add `release` beside `variables` in the request body. For your own integration, use the release returned by your first query.

```json
{
  "release": "2026.11.2",
  "variables": { "trait": "T2D", "library": "mouse_msigdb", "topGenes": 5, "setsPerGene": 3 },
  "claims": ["measurement", "tier-combined", "tier-direct", "tier-indirect", "tier-joint", "tier-marginal", "roster"]
}
```

### Use GraphQL for the same query

GraphQL is another way to query the service. Send the operation to `POST {{api}}/v1/graphql` as a JSON body with a `query` string, or open that address in a browser for the explorer, whose examples also show how to build more specific questions. The result is the JSON value at `data.runQuery`; `runQuery` takes no field selection.

```graphql
query {
  runQuery(
    collection: "{{collection}}"
    query: "top-genes-with-sets"
    variables: {
      trait: "KPN.TRAIT:0000398"
      library: "mouse_msigdb"
      topGenes: 5
      setsPerGene: 3
    }
    claims: ["measurement", "tier-combined", "tier-direct", "tier-indirect",
             "tier-joint", "tier-marginal", "roster"]
  )
}
```

## Reference

- [Query catalog]({{api}}/v1/queries): available queries, parameters, metric definitions and examples.
- [REST API reference]({{api}}/v1/docs): the technical reference for web requests and response formats.
- [GraphQL explorer]({{api}}/v1/graphql): browser-based query editor, schema and examples.
- [KPN trait registry](https://broadinstitute.github.io/kpn-data-models/): trait identifiers, aliases and ontology mappings.
- [DAPPER documentation](https://broadinstitute.github.io/dapper/): definitions of claims, scores, source files and provenance.
- [Querying OpenDORE](/docs/querying): the query catalog, REST and GraphQL for every collection.
