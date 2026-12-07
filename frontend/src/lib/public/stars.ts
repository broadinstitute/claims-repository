// Stars and trending (contract round 2, sections B and C): the shapes the API sends, and the pure rules the pages
// apply to them. Nothing here imports server-only code, so the tests run it directly. Every member is optional:
// an API without stars or trending sends none of them, and the pages then show no counts and no trending row.

import type { CollectionSummary } from "./api";

/** POST /v1/account/collections/{key}/star | unstar. */
export type StarResult = { collection: string; starred: boolean; stars: number };

/** One entry of GET /v1/account/stars, newest star first. */
export type StarredCollection = {
  key: string; title: string; kind: string; organization: string | { key: string; name?: string | null } | null;
  stars: number; starred_at: string | null;
};

/** One entry of GET /v1/collections/trending; query_runs and new_stars are summed over the window. */
export type TrendingCollection = {
  key: string; title: string; kind: string; organization: string | { key: string; name?: string | null } | null;
  stars: number; query_runs: number; new_stars: number; score: number;
};
export type Trending = { window_days: number; collections: TrendingCollection[] };

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** The collection's star count, or null when the API does not report one (never guessed as 0). */
export const starsOf = (c: { stars?: unknown } | null | undefined): number | null => (isCount(c?.stars) ? Math.floor(c.stars) : null);
/** Successful query runs over the last 7 days, or null when not reported. */
export const queryRunsOf = (c: { query_runs_7d?: unknown } | null | undefined): number | null =>
  (isCount(c?.query_runs_7d) ? Math.floor(c.query_runs_7d) : null);

// --- the Star button's state ---------------------------------------------------------------------------------------

export type StarState = { starred: boolean; stars: number };

/** What the button shows the moment it is pressed: the wanted state, the count moved by one (never below 0).
 * Asking for the state it is already in changes nothing (star and unstar are idempotent). */
export function optimisticStar(current: StarState, want: boolean): StarState {
  if (current.starred === want) return current;
  return { starred: want, stars: Math.max(0, current.stars + (want ? 1 : -1)) };
}

/** The state after the server answered: its answer when it gave one, else the state before the press. */
export function settleStar(before: StarState, answer: Partial<StarResult> | null | undefined): StarState {
  if (answer && typeof answer.starred === "boolean" && isCount(answer.stars)) return { starred: answer.starred, stars: Math.floor(answer.stars) };
  return before;
}

/** Whether the signed-in person has starred `key`, from GET /v1/account/stars; null when that list is unknown. */
export function starredIn(list: StarredCollection[] | null | undefined, key: string): boolean | null {
  if (!Array.isArray(list)) return null;
  return list.some(s => s?.key === key);
}

/** Validates a GET /v1/account/stars body; null when it is not the contract's shape. */
export function readStarred(body: unknown): StarredCollection[] | null {
  const list = (body as { collections?: unknown } | null)?.collections;
  if (!Array.isArray(list)) return null;
  return list.filter((s): s is StarredCollection => !!s && typeof (s as StarredCollection).key === "string");
}

/** Validates a trending body; entries without a key or a score are dropped, and so are score-0 entries. */
export function readTrending(body: unknown): Trending | null {
  const b = body as Partial<Trending> | null;
  if (!b || !Array.isArray(b.collections)) return null;
  const collections = b.collections.filter((c): c is TrendingCollection =>
    !!c && typeof c.key === "string" && isCount(c.score) && c.score > 0);
  return { window_days: isCount(b.window_days) ? b.window_days : 7, collections };
}

// --- sorting /collections --------------------------------------------------------------------------------------------

export const SORTS = [
  { value: "trending", label: "Trending" },
  { value: "stars", label: "Most starred" },
  { value: "recent", label: "Recently updated" },
  { value: "name", label: "A–Z" },
] as const;
export type Sort = (typeof SORTS)[number]["value"];

export const parseSort = (value: unknown): Sort | null =>
  (SORTS.some(s => s.value === value) ? value as Sort : null);

type Sortable = Pick<CollectionSummary, "id" | "title"> & { stars?: unknown; query_runs_7d?: unknown; updated_at?: unknown; last_activity_at?: unknown };

const timeOf = (c: Sortable): number | null => {
  for (const value of [c.updated_at, c.last_activity_at]) {
    if (typeof value === "string") { const t = Date.parse(value); if (!Number.isNaN(t)) return t; }
  }
  return null;
};

/** Which sorts this list can honour: trending and stars need the counts, recent a timestamp or a round-2 API (one
 * that reports stars also sorts by ?sort=recent itself). A–Z always works. */
export function availableSorts(list: Sortable[], trendingKnown: boolean): Sort[] {
  const counts = list.length > 0 && list.every(c => starsOf(c) !== null);
  const runs = list.length > 0 && list.every(c => queryRunsOf(c) !== null);
  const times = list.length > 0 && list.every(c => timeOf(c) !== null);
  return SORTS.map(s => s.value).filter(s =>
    s === "name" || (s === "stars" && counts) || (s === "trending" && (trendingKnown || runs)) || (s === "recent" && (times || counts)));
}

/**
 * Puts the list in `sort` order. The API was asked for that order (?sort=); an API that ignores the parameter
 * answers in its default order, so the list is sorted here too. The sort is stable and keys only on the sort's own
 * measure, so a list the API already sorted keeps the API's order, tie-breaks included.
 * - trending: the trending ranking when there is one (collections in it first, in its order), else 7-day query runs;
 * - stars: most stars first; recent: newest timestamp first, else the API's order; name: title, then key.
 */
/** Descending by a measure; a missing measure sorts last; equal measures keep their order. */
const desc = (a: number | null | undefined, b: number | null | undefined) =>
  (a === b || (a == null && b == null) ? 0 : a == null ? 1 : b == null ? -1 : b - a);

export function sortCollections<T extends Sortable>(list: T[], sort: Sort | null, trending?: Pick<TrendingCollection, "key">[] | null): T[] {
  if (!sort) return list;
  const out = [...list];
  if (sort === "name") {
    return out.sort((a, b) => (a.title || a.id).localeCompare(b.title || b.id, "en", { sensitivity: "base" }) || a.id.localeCompare(b.id));
  }
  if (sort === "stars") return out.sort((a, b) => desc(starsOf(a), starsOf(b)));
  if (sort === "recent") return out.sort((a, b) => desc(timeOf(a), timeOf(b)));
  if (trending && trending.length) {
    // Rank 0 is the top, so the measure is the negated rank.
    const rank = new Map(trending.map((t, i) => [t.key, -i]));
    return out.sort((a, b) => desc(rank.get(a.id), rank.get(b.id)));
  }
  return out.sort((a, b) => desc(queryRunsOf(a), queryRunsOf(b)));
}
