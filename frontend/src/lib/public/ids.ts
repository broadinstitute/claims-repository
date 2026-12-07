// Identifier helpers for the public OpenDORE pages. Pure functions with no server or React imports, so the node
// tests can load them. The admin console has its own copies inside "use client" modules, which server components
// cannot call.

export const DAPPER_ID = /^dapper:[A-Za-z]+\.[A-Za-z0-9_-]{1,200}$/;
export const isDapperId = (value: unknown): value is string => typeof value === "string" && DAPPER_ID.test(value);
export const classOf = (id: string) => id.slice(id.indexOf(":") + 1, id.indexOf("."));
export const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
export const shortId = (id: string) => (id.length > 30 ? `${id.slice(0, 18)}…${id.slice(-6)}` : id);
export const objectHref = (id: string) => `/objects/${id}`;

/** The dapper id a visitor typed or pasted: the id itself, or any URL whose path ends in one (a resolver URL, an
 * OpenDORE object page). Null when the input names no dapper id, so it is searched as text instead. */
export function resolveInput(input: string | null | undefined): string | null {
  const value = (input ?? "").trim();
  if (!value) return null;
  if (DAPPER_ID.test(value)) return value;
  let path: string;
  try { path = decodeURIComponent(new URL(value).pathname); } catch { return null; }
  const last = path.replace(/\/+$/, "").split("/").pop() ?? "";
  return isDapperId(last) ? last : null;
}

/** A route param as the dapper id it names, decoding it if the browser sent it percent-encoded. */
export function idParam(raw: string): string | null {
  let value = raw;
  if (value.includes("%")) { try { value = decodeURIComponent(value); } catch { return null; } }
  return isDapperId(value) ? value : null;
}

// prefix:local, where the prefix starts with a letter. Excludes URLs (handled separately) and anything with spaces.
const CURIE = /^[A-Za-z][A-Za-z0-9._-]*:[^\s/][^\s]*$/;
export const isCurie = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 500 && CURIE.test(value) && !isDapperId(value) && !isHttpUrl(value);

export const isHttpUrl = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value)) return false;
  try { const url = new URL(value); return url.protocol === "http:" || url.protocol === "https:"; } catch { return false; }
};

export type Links = Record<string, string>;
export type LinksByCollection = Record<string, Links>;
export type CurieLink = { href: string; collection: string | null };

/** The external links the API gave for a CURIE. `links` holds the expansion the object's collections agree on;
 * `links_by_collection` holds each collection's own when they disagree. Nothing is ever expanded here: no entry
 * from the API means no link. Only http(s) targets are kept. */
export function curieLinks(curie: string, links?: Links | null, byCollection?: LinksByCollection | null): CurieLink[] {
  const agreed = links?.[curie];
  if (isHttpUrl(agreed)) return [{ href: agreed, collection: null }];
  const out: CurieLink[] = [];
  const seen = new Set<string>();
  for (const [collection, map] of Object.entries(byCollection ?? {})) {
    const href = map?.[curie];
    if (isHttpUrl(href) && !seen.has(href)) { seen.add(href); out.push({ href, collection }); }
  }
  return out;
}

/** Every dapper id anywhere in a document (nested lists and maps included), in first-seen order, except its own. */
export function referencedIds(document: unknown, self?: string): string[] {
  const found = new Set<string>();
  const walk = (value: unknown) => {
    if (isDapperId(value)) { if (value !== self) found.add(value); }
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(document);
  return [...found];
}

/** The string ids in a reference-list slot (stored documents are not schema-validated). */
export const idList = (value: unknown): string[] => (Array.isArray(value) ? value.filter(isDapperId) : isDapperId(value) ? [value] : []);

/** A ScientificAccount's question: a `question` slot (DAPPER 0.2), else the first Question or KnowledgeGap in its
 * ordered `framing` (0.3). */
export function questionOf(account: Record<string, unknown>): string | null {
  if (isDapperId(account.question)) return account.question;
  return idList(account.framing).find(f => f.startsWith("dapper:Question.") || f.startsWith("dapper:KnowledgeGap.")) ?? null;
}

/** One readable line for a stored document, from the slots that usually carry one. */
export function labelOf(doc: Record<string, unknown> | null | undefined): string | null {
  if (!doc) return null;
  if (doc.class_name === "ClaimScore" && text(doc.metric) && doc.value !== undefined) return `${text(doc.metric)} = ${String(doc.value)}`;
  if (doc.class_name === "ValueLocator" && text(doc.value_text)) return `“${text(doc.value_text)}”`;
  for (const slot of ["name", "title", "statement", "text", "label", "description", "filename"]) {
    const value = text(doc[slot]);
    if (value) return value;
  }
  return null;
}

/** Splits n items into chunks of at most size (objects:batchGet takes 500 ids a call). */
export function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

const nf = new Intl.NumberFormat("en-US");
export const number = (value: number | null | undefined) => (value === null || value === undefined ? "—" : nf.format(value));
export const plural = (n: number, one: string, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;

export type CollectionRef = { key: string; title?: string | null; version?: string | null };
export type Presented = {
  stored: Record<string, unknown>; collections?: CollectionRef[]; links: Links | null; byCollection: LinksByCollection | null;
};

/** Splits GET /v1/objects/{id} into the stored document and the members the API adds for presentation, which are
 * not slots of the object. An API that adds them always sends `collections`; without it, nothing is removed (an
 * older API, so a `links` slot is stored content). The identifier map is `links`, or `identifier_links` for the
 * classes whose stored document has a `links` slot of its own: then `links` is stored and is kept. */
export function splitPresented(document: Record<string, unknown>): Presented {
  if (!Array.isArray(document.collections)) return { stored: document, links: null, byCollection: null };
  const mapKey = "identifier_links" in document ? "identifier_links" : "links";
  const asMap = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, never> : null);
  const stored: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(document)) if (k !== "collections" && k !== mapKey && k !== "links_by_collection") stored[k] = v;
  const collections = (document.collections as unknown[]).filter((c): c is CollectionRef =>
    !!c && typeof c === "object" && typeof (c as CollectionRef).key === "string");
  return { stored, collections, links: asMap(document[mapKey]), byCollection: asMap(document.links_by_collection) };
}
