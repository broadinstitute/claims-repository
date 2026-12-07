import "server-only";
import { apiBase } from "@/lib/admin/gateway";
import { chunks, isDapperId } from "./ids";

// Server-side reads of the claims API's public routes (/v1/...), for the public OpenDORE pages. No credential is
// sent and none is needed: these are the routes anyone can call. The browser never talks to the API through this
// app; pages render on the server.

const TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** A path under the API's /v1, with query parameters; repeated values for array parameters. */
function url(path: string, params?: Record<string, string | number | string[] | null | undefined>) {
  const target = new URL(`${apiBase()}/v1/${path}`);
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value === null || value === undefined || value === "") continue;
    for (const v of Array.isArray(value) ? value : [value]) target.searchParams.append(key, String(v));
  }
  return target;
}

async function detail(response: Response) {
  try {
    const body = await response.json();
    if (typeof body?.detail === "string") return body.detail;
  } catch { /* not JSON */ }
  return `${response.status} ${response.statusText}`;
}

async function request(path: string, init: RequestInit & { params?: Parameters<typeof url>[1] } = {}) {
  const { params, ...rest } = init;
  try {
    return await fetch(url(path, params), {
      cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS), ...rest,
      headers: { Accept: "application/json", ...(rest.headers ?? {}) },
    });
  } catch (error) {
    const reason = error instanceof Error && error.name === "TimeoutError" ? "did not answer in time" : "could not be reached";
    throw new ApiError(503, `The registry API ${reason}.`);
  }
}

export async function get<T>(path: string, params?: Parameters<typeof url>[1]): Promise<T> {
  const response = await request(path, { params });
  if (!response.ok) throw new ApiError(response.status, await detail(response));
  return response.json() as Promise<T>;
}

/** The value, or null when the API answers 404. */
export async function getOrNull<T>(path: string, params?: Parameters<typeof url>[1]): Promise<T | null> {
  try { return await get<T>(path, params); } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export const seg = encodeURIComponent;

// --- shapes (only the members the pages read; the API may send more) --------------------------------------------

export type Doc = Record<string, unknown>;

/** GET /v1/objects/{id}: the stored document, plus presentation-only members when the API provides them (split
 * them off with splitPresented). */
export type ObjectDocument = Doc & { id: string; class_name?: string };

export type ObjectResult =
  | { kind: "found"; document: ObjectDocument }
  | { kind: "elsewhere"; location: string }
  | { kind: "missing"; detail: string };

/** Dereferences one id. The API redirects (307) an id it knows to be hosted by another service; that is returned
 * as `elsewhere` rather than followed. */
export async function getObject(id: string): Promise<ObjectResult> {
  if (!isDapperId(id)) return { kind: "missing", detail: "This is not a dapper identifier." };
  const response = await request(`objects/${seg(id)}`, { redirect: "manual" });
  if (response.status >= 300 && response.status < 400) {
    return { kind: "elsewhere", location: response.headers.get("location") ?? "" };
  }
  if (response.status === 404) return { kind: "missing", detail: await detail(response) };
  if (!response.ok) throw new ApiError(response.status, await detail(response));
  return { kind: "found", document: await response.json() as ObjectDocument };
}

/** Many stored documents (POST /v1/objects:batchGet, a read), 500 ids per call. */
export async function getMany(ids: string[]): Promise<Map<string, Doc>> {
  const out = new Map<string, Doc>();
  const wanted = [...new Set(ids.filter(isDapperId))];
  await Promise.all(chunks(wanted, 500).map(async part => {
    const response = await request("objects:batchGet", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: part }),
    });
    if (!response.ok) throw new ApiError(response.status, await detail(response));
    const body = await response.json() as { objects: Record<string, Doc> };
    for (const [id, doc] of Object.entries(body.objects ?? {})) out.set(id, doc);
  }));
  return out;
}

export type LineageNode = { id: string; class_name: string | null; name: string | null; stored: boolean; direction: "self" | "outgoing" | "incoming" | string; depth: number };
export type LineageEdge = { from: string; to: string; label: string; kind: string };
export type Lineage = { id: string; depth: number; nodes: LineageNode[]; edges: LineageEdge[]; truncated: boolean };

export type ObjectHit = { id: string; class_name: string; label: string | null; times_seen: number };
export type ObjectPage = { total: number; limit: number; offset: number; objects: ObjectHit[]; total_capped?: boolean };

/** An organization as the public routes name it (contract: `{key, name} | null`; absent from older APIs). */
export type OrgSummary = { key: string; name: string | null } | null;

export type CollectionSummary = {
  id: string; kind: string; title: string; description: string | null; methods: string[];
  current_release: string | null; version: string | null; datasets: number; objects: number;
  organization?: OrgSummary; state?: string | null; claims?: number | { minted?: number } | null;
  /** Round 2 (contract B): absent from older APIs. */
  stars?: number; query_runs_7d?: number;
};

type FileRelease = { id: string; version: string; published_at: string | null; git_commit: string | null };
type ObjectRelease = { collection: string; version: string; state: string; release_id: string | null; opened_at: string | null; closed_at: string | null };
export type CollectionRelease = FileRelease | ObjectRelease;

export type Metric = { description?: string; scale?: string; better?: string; score_kind?: string; interpretation?: string };
export type CollectionDetail = {
  id: string; kind?: string; title: string; description: string | null; owners: unknown[]; methods: string[];
  dapper_profile: string; release: { id: string | null; version: string; git_commit: string | null } | null;
  organization?: OrgSummary;
  /** Round 2 (contract B): absent from older APIs. */
  stars?: number; query_runs_7d?: number;
  releases: CollectionRelease[]; queries: string[]; dapper_document: string;
  prefixes?: Record<string, string>;
  // file collections
  dataset_dimensions?: unknown; datasets_page?: { total: number };
  datasets?: { id: string; dimensions: Record<string, { value: string; label: string | null }>; counts?: Record<string, number> }[];
  metrics?: Record<string, Metric>; templates?: { name: string; version: string; for: string; claims: string[] }[];
  claims?: { minted: number };
  // object collections
  objects?: { total: number; classes: Record<string, number> }; object_kinds?: Record<string, unknown>; vocabulary?: string[];
};

export type DimensionValue = { value: string; label?: string | null; datasets?: number };
export type QueryParam = {
  type?: string; required?: boolean; default?: unknown; description?: string; dimension?: string; min?: number; max?: number;
  values?: { count?: number; sample?: DimensionValue[]; all?: string };
};
export type QueryRun = {
  graphql?: { query?: string; variables?: { variables?: Record<string, unknown> } & Record<string, unknown> };
  rest?: { method?: string; path?: string; body?: { variables?: Record<string, unknown> } & Record<string, unknown> };
};
export type CatalogQuery = {
  name: string; description?: string; params?: Record<string, QueryParam>; notes?: unknown; release?: { id?: string; version?: string };
  claims?: string[]; run?: QueryRun; returns?: unknown;
};

/** GET /v1/collections/{key}/docs (contract section 4). */
export type DocsIndex = { collection: string; pages: { page: string; title: string; updated_at: string | null }[] };
/** GET /v1/collections/{key}/docs/{page}. */
export type DocsPage = { collection: string; page: string; title: string; markdown: string; file_id: string | null; updated_at: string | null };

export type ReleaseStatus = ObjectRelease & { objects: number; classes: Record<string, number>; deposits: number };

/** The ids of one class of a closed object release (GET .../members, one id per line). */
export async function getMembers(collection: string, version: string, className: string): Promise<string[] | null> {
  const response = await request(`collections/${seg(collection)}/releases/${seg(version)}/members`, {
    params: { class: className }, headers: { Accept: "text/plain" },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new ApiError(response.status, await detail(response));
  return (await response.text()).split("\n").map(line => line.trim()).filter(Boolean);
}
