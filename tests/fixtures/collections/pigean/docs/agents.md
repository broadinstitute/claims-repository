# Using PIGEAN from an AI agent

Give the prompt below to an agent with an HTTP tool or terminal access. It reads the query catalog to check the available parameters, then retrieves results through GraphQL.

A chat interface that cannot make HTTP requests needs an appropriate tool connection first. Without one, an agent will tend to answer from memory instead of from the returned results.

## The prompt

```text
Use the PIGEAN beta of the claims repository to retrieve the five genes with the highest combined support for type 2 diabetes, with up to three associated gene sets per gene.

Use an HTTP tool or a terminal with network access to execute the requests.

1. Read the query catalog:
GET {{api}}/v1/queries
Inspect the available queries, parameters, defaults and metric definitions. Confirm that {{collection}}/top-genes-with-sets is available.

2. Resolve the trait:
GET {{api}}/v1/collections/{{collection}}/dimensions/trait?search=T2D
Use KPN.TRAIT:0000398 (type 2 diabetes), not the separate BMI-adjusted trait. Confirm that mouse_msigdb is an available gene-set library in the catalog.

3. Send this GraphQL operation to:
POST {{api}}/v1/graphql
Content-Type: application/json
Encode the operation as a JSON body with a "query" string:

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

Check the HTTP status and any top-level GraphQL errors. The result is the JSON value at data.runQuery; runQuery does not take a GraphQL field selection.

4. Report:
- A table of gene identifiers, combined, log_bf and prior scores, with each measurement claim ID and resolver URL, and the tier each tier claim states.
- The returned gene sets for each gene and their beta and beta_uncorrected scores. Note any missing sets or response warnings.
- The collection release ID and version, dataset dimensions and bound query parameters.
- A brief explanation of the metric definitions. These scores are method-specific, not probabilities or evidence of therapeutic efficacy.

For the first gene, follow its measurement resolver URL and inspect the evidence and value locators in the query response. Report the source file ID and location of the combined score. Distinguish inspecting these references from verifying the original file bytes.

Use only returned results. If network access is unavailable, or a request fails, report that limitation and the error instead of supplying inferred values. Preserve the response and use its returned release for any follow-up query that should refer to the same release.
```

## Adapting it

- **Another disease.** Replace the question, then resolve its trait identifier with the dimension search in step 2 before querying. Several traits can match a short name; pick the one whose label you mean.
- **Another library.** The catalog lists the gene-set libraries each release holds under the `library` parameter.
- **Follow-up questions.** Pass the release the first response returned (`release: "<version>"` beside `variables`), so later answers refer to the same data.
- **Citing results.** Ask the agent to keep claim IDs and resolver URLs with every number it reports. Each ID resolves to the claim with its evidence, so a reader can check the answer.

The [results guide](/collections/{{collection}}/docs/guide) explains the scores, the claims each row carries and the REST form of the same request.
