import assert from "node:assert/strict";
import { test } from "node:test";
import { curlExample, exampleVariables, graphqlExample, graphqlLiteral, paramSummary, restExample, shellQuote } from "../src/lib/public/query-examples";
import type { CatalogQuery } from "../src/lib/public/api";

// The shape GET /v1/collections/pigean/queries returns (trimmed): the stock example asks for IBD, which this
// release does not hold, and the catalog's sample is the whole list.
const TOP: CatalogQuery = {
  name: "top-genes-with-sets",
  params: {
    trait: { type: "string", required: true, dimension: "trait", values: { count: 1, sample: [{ value: "KPN.TRAIT:0000505", label: "Inflammatory bowel disease (IBD)" }] } },
    library: { type: "string", default: "cfde-inc-v2", dimension: "library", values: { count: 1, sample: [{ value: "cfde-inc-v2" }] } },
    topGenes: { type: "integer", default: 20, min: 0, max: 200 },
  },
  run: { rest: { method: "POST", path: "/v1/collections/pigean/queries/top-genes-with-sets:run", body: { variables: { trait: "IBD", priorMax: 0.5, topGenes: 20 } } } },
};

test("examples use the catalog's variables, swapping a dimension value the release does not hold", () => {
  const { variables, swapped } = exampleVariables(TOP);
  assert.deepEqual(variables, { trait: "KPN.TRAIT:0000505", priorMax: 0.5, topGenes: 20 });
  assert.deepEqual(swapped, ["trait"]);
  // A value in the sample stays; a partial sample (count > sample) is never second-guessed.
  const partial: CatalogQuery = { ...TOP, params: { trait: { ...TOP.params!.trait, values: { count: 40, sample: [{ value: "KPN.TRAIT:0000505" }] } } } };
  assert.deepEqual(exampleVariables(partial).swapped, []);
  // Without a run block: required params, from the sample or default.
  assert.deepEqual(exampleVariables({ name: "q", params: TOP.params }).variables, { trait: "KPN.TRAIT:0000505" });
});

test("GraphQL literal, REST body and curl line", () => {
  assert.equal(graphqlLiteral({ a: "x\"y", b: [1, null, true], "bad-key": 1 }), '{\n  a: "x\\"y"\n  b: [1, null, true]\n}');
  const gql = graphqlExample("pigean", "top-genes-with-sets", { trait: "KPN.TRAIT:0000505", topGenes: 2 });
  assert.match(gql, /runQuery\(\n    collection: "pigean"\n    query: "top-genes-with-sets"\n    variables: \{\n      trait: "KPN.TRAIT:0000505"\n      topGenes: 2\n    \}\n  \)/);
  assert.match(restExample("pigean", "top", { a: 1 }), /^POST \/v1\/collections\/pigean\/queries\/top:run\n/);
  const curl = curlExample("https://api.example.org/claims", "pigean", "top", { name: "it's" });
  assert.ok(curl.startsWith("curl -X POST 'https://api.example.org/claims/v1/collections/pigean/queries/top:run'"));
  assert.ok(curl.includes(`"name": "it'\\''s"`));
  assert.equal(shellQuote("a'b"), `'a'\\''b'`);
  assert.equal(paramSummary({ type: "integer", default: 20, min: 0, max: 200 }), "integer, default 20, 0 to 200");
  assert.equal(paramSummary({ type: "string", required: true }), "string, required");
});
