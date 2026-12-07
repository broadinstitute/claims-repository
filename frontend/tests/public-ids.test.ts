import assert from "node:assert/strict";
import { test } from "node:test";
import { chunks, curieLinks, idList, idParam, isCurie, isHttpUrl, questionOf, referencedIds, resolveInput, splitPresented } from "../src/lib/public/ids";

const CLAIM = "dapper:Claim.0PUXfudRsecDkqiSX_8TONtcwuQrIP2n";

test("resolve box: ids and URLs ending in one open the object; anything else is searched", () => {
  assert.equal(resolveInput(CLAIM), CLAIM);
  assert.equal(resolveInput(`  ${CLAIM}  `), CLAIM);
  assert.equal(resolveInput(`https://api-qa.example.org/api/claims/v1/objects/${CLAIM}`), CLAIM);
  assert.equal(resolveInput(`https://opendore.example.org/objects/${encodeURIComponent(CLAIM)}/`), CLAIM);
  assert.equal(resolveInput("LITAF inflammatory"), null);
  assert.equal(resolveInput("dapper:Claim."), null);
  assert.equal(resolveInput("dapper:Claim.abc def"), null);
  assert.equal(resolveInput(""), null);
  assert.equal(resolveInput(null), null);
});

test("route params: plain or percent-encoded ids; anything else refused", () => {
  assert.equal(idParam(CLAIM), CLAIM);
  assert.equal(idParam(encodeURIComponent(CLAIM)), CLAIM);
  assert.equal(idParam("dapper%3AClaim.%"), null);
  assert.equal(idParam("not-an-id"), null);
  assert.equal(idParam("dapper:Claim.x/../y"), null);
});

test("CURIEs are told apart from dapper ids, URLs and prose", () => {
  assert.equal(isCurie("hgnc.symbol:LITAF"), true);
  assert.equal(isCurie("KPN.TRAIT:0000505"), true);
  assert.equal(isCurie("biolink:genetically_associated_with"), true);
  assert.equal(isCurie(CLAIM), false);
  assert.equal(isCurie("https://example.org/x"), false);
  assert.equal(isCurie("s3://bucket/key"), false);
  assert.equal(isCurie("Note: this is prose"), false);
  assert.equal(isCurie("2026-11-10 22:52:43"), false);
  assert.equal(isHttpUrl("javascript:alert(1)"), false);
  assert.equal(isHttpUrl("https://identifiers.org/hgnc.symbol:LITAF"), true);
});

test("links: only what the API supplied, agreed first, else one per collection; never invented", () => {
  const links = { "hgnc.symbol:LITAF": "https://identifiers.org/hgnc.symbol:LITAF" };
  const byCollection = {
    pigean: { "KPN.TRAIT:0000505": "https://kpn.example.org/trait/0000505" },
    other: { "KPN.TRAIT:0000505": "https://elsewhere.example.org/KPN.TRAIT:0000505" },
    same: { "KPN.TRAIT:0000505": "https://kpn.example.org/trait/0000505" },
  };
  assert.deepEqual(curieLinks("hgnc.symbol:LITAF", links, byCollection), [{ href: links["hgnc.symbol:LITAF"], collection: null }]);
  assert.deepEqual(curieLinks("KPN.TRAIT:0000505", links, byCollection), [
    { href: "https://kpn.example.org/trait/0000505", collection: "pigean" },
    { href: "https://elsewhere.example.org/KPN.TRAIT:0000505", collection: "other" },
  ]);
  assert.deepEqual(curieLinks("MONDO:0005011", links, byCollection), []);
  assert.deepEqual(curieLinks("hgnc.symbol:LITAF", undefined, undefined), []);
  assert.deepEqual(curieLinks("x:y", { "x:y": "javascript:alert(1)" }, { c: { "x:y": "data:text/html,hi" } }), []);
});

test("referenced ids: every dapper id anywhere in a document, once, except its own", () => {
  const doc = {
    id: CLAIM, proposition: "dapper:Proposition.a", has_evidence: ["dapper:EvidenceItem.b", "dapper:EvidenceItem.b"],
    nested: { deep: [{ x: "dapper:File.c" }] }, subject_entity: "hgnc.symbol:LITAF", self: CLAIM,
  };
  assert.deepEqual(referencedIds(doc, CLAIM), ["dapper:Proposition.a", "dapper:EvidenceItem.b", "dapper:File.c"]);
  assert.deepEqual(idList(["dapper:Claim.a", 3, "text"]), ["dapper:Claim.a"]);
  assert.deepEqual(idList("dapper:Claim.a"), ["dapper:Claim.a"]);
});

test("an account's question: question slot, else the first Question or KnowledgeGap in framing", () => {
  assert.equal(questionOf({ question: "dapper:Question.q" }), "dapper:Question.q");
  assert.equal(questionOf({ framing: ["dapper:Hypothesis.h", "dapper:KnowledgeGap.g", "dapper:Question.q"] }), "dapper:KnowledgeGap.g");
  assert.equal(questionOf({ framing: "dapper:Question.q" }), "dapper:Question.q");
  assert.equal(questionOf({}), null);
});

test("chunks split batch reads at 500", () => {
  assert.deepEqual(chunks([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.equal(chunks(Array.from({ length: 1001 }, (_, i) => i), 500).length, 3);
});

test("presentation members are split from the stored document, never a stored links slot", () => {
  const stored = { id: CLAIM, class_name: "Claim", statement: "s" };
  // An API without presentation members: the document is returned whole.
  assert.deepEqual(splitPresented({ ...stored, links: { a: "b" } }), { stored: { ...stored, links: { a: "b" } }, links: null, byCollection: null });
  // With them: collections, links and links_by_collection come off.
  const links = { "hgnc.symbol:LITAF": "https://identifiers.org/hgnc.symbol:LITAF" };
  const split = splitPresented({ ...stored, collections: [{ key: "pigean", title: "PIGEAN", version: "1" }, { bad: 1 }], links, links_by_collection: { pigean: links } });
  assert.deepEqual(split.stored, stored);
  assert.deepEqual(split.collections, [{ key: "pigean", title: "PIGEAN", version: "1" }]);
  assert.deepEqual(split.links, links);
  assert.deepEqual(split.byCollection, { pigean: links });
  // A class with its own links slot gets the map as identifier_links; its stored links stay.
  const graph = { id: "dapper:CausalGraph.x", class_name: "CausalGraph", links: ["dapper:CausalLink.y"] };
  const g = splitPresented({ ...graph, collections: [], identifier_links: links });
  assert.deepEqual(g.stored, graph);
  assert.deepEqual(g.links, links);
  assert.deepEqual(g.collections, []);
});
