import "server-only";
import { cache } from "react";
import { attempt } from "@/components/public/problem";
import { ApiError, get, getOrNull, seg, type CollectionDetail, type DocsIndex, type DocsPage } from "./api";

// Reads shared by a collection's layout (heading and tabs) and its tab pages, made once per request.

export const COLLECTION_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const DOCS_PAGE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export const loadCollection = cache((key: string, release?: string) =>
  attempt(() => getOrNull<CollectionDetail>(`collections/${seg(key)}`, { release, first: 20 })));

export type DocsState =
  | { status: "ok"; pages: DocsIndex["pages"] }
  | { status: "unavailable" }
  | { status: "error"; error: string };

/** The collection's docs pages. A 404 for a collection that exists means the API has no docs routes yet. */
export const loadDocsIndex = cache(async (key: string): Promise<DocsState> => {
  try {
    const index = await get<DocsIndex>(`collections/${seg(key)}/docs`);
    return { status: "ok", pages: Array.isArray(index.pages) ? index.pages : [] };
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return { status: "unavailable" };
    return { status: "error", error: error instanceof ApiError ? error.message : "The registry API returned something this page could not read." };
  }
});

export async function loadDocsPage(key: string, page: string) {
  return attempt(() => getOrNull<DocsPage>(`collections/${seg(key)}/docs/${seg(page)}`));
}
