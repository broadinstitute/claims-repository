import assert from "node:assert/strict";
import { test } from "node:test";
import { buildLlmsTxt, oneLine } from "../src/lib/public/llms";

const docs = [{ slug: "getting-started", title: "Getting started", summary: "What OpenDORE holds." }, { slug: "cli", title: "The odore CLI", summary: "Install it." }];

test("llms.txt follows llmstxt.org: title, summary, then link sections", () => {
  const text = buildLlmsTxt({ site: "https://site.example/", api: "https://api.example/claims/", docs, collections: [
    { key: "pigean", title: "PIGEAN results", description: "Gene and gene-set\nassociations.", docs: [{ page: "guide", title: "PIGEAN results guide" }] },
    { key: "reveal-demo", title: "REVEAL", description: null, docs: [] },
  ] });
  const lines = text.split("\n");
  assert.equal(lines[0], "# OpenDORE");
  assert.match(lines[2], /^> OpenDORE \(Open Digital Object Registry and Exchange\)/);
  assert.ok(text.endsWith("\n") && !text.endsWith("\n\n"));
  assert.ok(lines.includes("- [Getting started](https://site.example/docs/getting-started): What OpenDORE holds."));
  assert.ok(lines.includes("- [Query catalog](https://api.example/claims/v1/queries): every collection's queries, parameters, defaults and examples (JSON)"));
  assert.ok(lines.some(l => l.startsWith("- [OpenAPI specification](https://api.example/claims/v1/openapi.yaml)")));
  assert.ok(lines.includes("- [PIGEAN results](https://site.example/collections/pigean): Gene and gene-set associations."));
  assert.ok(lines.includes("- [PIGEAN results: PIGEAN results guide](https://site.example/collections/pigean/docs/guide)"));
  assert.ok(lines.includes("- [REVEAL](https://site.example/collections/reveal-demo)"));
  // Sections in order, each an H2.
  const h2 = lines.filter(l => l.startsWith("## "));
  assert.deepEqual(h2, ["## Docs", "## API", "## Collections"]);
  assert.match(text, /odore login/);
});

test("without the API, llms.txt still lists the docs and the API, and no collections section", () => {
  const text = buildLlmsTxt({ site: "https://site.example", api: "https://api.example", docs, collections: null });
  assert.doesNotMatch(text, /## Collections/);
  assert.match(text, /## Docs\n\n- \[Getting started\]/);
  assert.match(text, /https:\/\/api\.example\/v1\/openapi\.yaml/);
  assert.doesNotMatch(buildLlmsTxt({ site: "s", api: "a", docs, collections: [] }), /## Collections/);
});

test("publisher-supplied titles cannot break a link or a line", () => {
  assert.equal(oneLine("A [title](javascript:x)\nwith\tbreaks"), "A title(javascript:x) with breaks");
  assert.equal(oneLine("x".repeat(300), 10), `${"x".repeat(9)}…`);
  const text = buildLlmsTxt({ site: "https://s", api: "https://a", docs: [], collections: [{ key: "k", title: "Evil](https://x)\n## Injected", description: "d", docs: [{ page: "p/../x", title: "t" }] }] });
  assert.ok(!text.split("\n").includes("## Injected"));
  assert.match(text, /- \[Evil\(https:\/\/x\) ## Injected\]\(https:\/\/s\/collections\/k\)/);
  assert.match(text, /collections\/k\/docs\/p%2F..%2Fx/);
});
