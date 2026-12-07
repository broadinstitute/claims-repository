import assert from "node:assert/strict";
import { test } from "node:test";
import {
  availableSorts, optimisticStar, parseSort, queryRunsOf, readStarred, readTrending, settleStar, sortCollections, starredIn, starsOf,
} from "../src/lib/public/stars";

test("star counts show only when the API reports them; a missing count is never 0", () => {
  assert.equal(starsOf({ stars: 3 }), 3);
  assert.equal(starsOf({ stars: 0 }), 0);
  for (const c of [{}, { stars: null }, { stars: "3" }, { stars: -1 }, { stars: Number.NaN }, null, undefined]) {
    assert.equal(starsOf(c as { stars?: unknown }), null, JSON.stringify(c));
  }
  assert.equal(queryRunsOf({ query_runs_7d: 12 }), 12);
  assert.equal(queryRunsOf({}), null);
});

test("the Star button moves at once, then shows the server's answer or goes back", () => {
  const off = { starred: false, stars: 4 };
  assert.deepEqual(optimisticStar(off, true), { starred: true, stars: 5 });
  assert.deepEqual(optimisticStar({ starred: true, stars: 5 }, false), { starred: false, stars: 4 });
  // Asking for the state it is in changes nothing; the count never goes below 0.
  assert.equal(optimisticStar(off, false), off);
  assert.deepEqual(optimisticStar({ starred: true, stars: 0 }, false), { starred: false, stars: 0 });
  // The server's answer wins (someone else starred meanwhile); no usable answer puts the old state back.
  assert.deepEqual(settleStar(off, { collection: "pigean", starred: true, stars: 7 }), { starred: true, stars: 7 });
  assert.equal(settleStar(off, null), off);
  assert.equal(settleStar(off, { starred: true }), off);
  assert.equal(settleStar(off, { starred: true, stars: -2 }), off);
});

test("your own stars come from GET /v1/account/stars, and only from a body of that shape", () => {
  const list = readStarred({ collections: [{ key: "pigean", title: "PIGEAN", kind: "files", organization: null, stars: 2, starred_at: null }, { title: "no key" }] });
  assert.equal(list?.length, 1);
  assert.equal(starredIn(list, "pigean"), true);
  assert.equal(starredIn(list, "reveal-demo"), false);
  assert.equal(starredIn(null, "pigean"), null);
  assert.equal(readStarred({ detail: "Not Found" }), null);
  assert.equal(readStarred(null), null);
});

test("trending keeps entries with a key and a positive score, and defaults the window", () => {
  const t = readTrending({ window_days: 7, collections: [
    { key: "a", title: "A", kind: "files", organization: null, stars: 1, query_runs: 10, new_stars: 1, score: 15 },
    { key: "b", title: "B", kind: "objects", organization: { key: "o" }, stars: 0, query_runs: 0, new_stars: 0, score: 0 },
    { title: "no key", score: 3 },
  ] });
  assert.deepEqual(t?.collections.map(c => c.key), ["a"]);
  assert.equal(readTrending({ collections: [] })?.window_days, 7);
  assert.equal(readTrending({ detail: "Collection trending not found" }), null);
  assert.equal(readTrending("nope"), null);
});

const list = [
  { id: "b-coll", title: "Beta", stars: 2, query_runs_7d: 1 },
  { id: "a-coll", title: "alpha", stars: 9, query_runs_7d: 0 },
  { id: "c-coll", title: "Gamma", stars: 2, query_runs_7d: 30 },
];

test("sort options: A–Z always; the others only when the API reports what they sort by", () => {
  assert.equal(parseSort("stars"), "stars");
  assert.equal(parseSort("STARS"), null);
  assert.equal(parseSort("__proto__"), null);
  assert.deepEqual(availableSorts(list, false), ["trending", "stars", "recent", "name"]);
  // An API without stars: only A–Z (and trending when the trending route answered).
  const old = list.map(({ id, title }) => ({ id, title }));
  assert.deepEqual(availableSorts(old, false), ["name"]);
  assert.deepEqual(availableSorts(old, true), ["trending", "name"]);
  assert.deepEqual(availableSorts([], false), ["name"]);
});

test("sorting falls back to the client when the API ignored ?sort, and keeps the API's order when it did not", () => {
  const ids = (l: { id: string }[]) => l.map(c => c.id);
  assert.deepEqual(ids(sortCollections(list, "name")), ["a-coll", "b-coll", "c-coll"]);
  // Most starred: ties keep the order the API gave (b before c here, c before b when the API put c first).
  assert.deepEqual(ids(sortCollections(list, "stars")), ["a-coll", "b-coll", "c-coll"]);
  assert.deepEqual(ids(sortCollections([list[2], list[1], list[0]], "stars")), ["a-coll", "c-coll", "b-coll"]);
  // Trending: the trending route's ranking first, the rest after in their order; without it, 7-day query runs.
  assert.deepEqual(ids(sortCollections(list, "trending", [{ key: "a-coll" }])), ["a-coll", "b-coll", "c-coll"]);
  assert.deepEqual(ids(sortCollections(list, "trending")), ["c-coll", "b-coll", "a-coll"]);
  // Recent: newest timestamp first; with none, the API's order.
  const dated = [{ id: "x", title: "X", updated_at: "2026-11-01T00:00:00Z" }, { id: "y", title: "Y", updated_at: "2026-12-01T00:00:00Z" }, { id: "z", title: "Z" }];
  assert.deepEqual(ids(sortCollections(dated, "recent")), ["y", "x", "z"]);
  assert.deepEqual(ids(sortCollections(list, "recent")), ids(list));
  // No sort: the list as the API gave it, not a copy re-ordered.
  assert.equal(sortCollections(list, null), list);
  // Missing counts sort last rather than as zero.
  assert.deepEqual(ids(sortCollections([{ id: "n", title: "N" }, { id: "s", title: "S", stars: 0 }], "stars")), ["s", "n"]);
});
