import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";

// The general docs: markdown in frontend/content/docs/<slug>.md, read when the pages are built (they are static,
// so a deployment needs nothing outside frontend/). This list is their order and the /docs index.

export type DocEntry = { slug: string; title: string; summary: string; group: "Start" | "Publish" | "Query" };

export const DOCS: DocEntry[] = [
  { slug: "getting-started", title: "Getting started", group: "Start", summary: "What OpenDORE holds, and the three things people do with it: query, publish, sign in." },
  { slug: "cli", title: "The odore CLI", group: "Publish", summary: "Install it, sign in from the terminal, and register, deposit, publish and push docs." },
  { slug: "organizations", title: "Organizations", group: "Publish", summary: "Personal and team organizations, owners and members, and which collections you may publish to." },
  { slug: "claim-templates", title: "Writing claim templates", group: "Publish", summary: "How a results collection turns rows of method output into DAPPER claims." },
  { slug: "query-templates", title: "Writing query templates", group: "Publish", summary: "Declare the questions a collection answers: parameters, plans, joins and limits." },
  { slug: "prefixes", title: "Prefixes", group: "Publish", summary: "How a collection declares the CURIE prefixes its objects use, and how the site links them." },
  { slug: "collection-docs", title: "Collection docs", group: "Publish", summary: "Write guides for your collection in markdown and push them with the CLI." },
  { slug: "querying", title: "Querying", group: "Query", summary: "The query catalog, REST and GraphQL runQuery, object reads, and what a response contains." },
];

export const docEntry = (slug: string) => DOCS.find(d => d.slug === slug);

/** The markdown of one page (build time). */
export async function readDoc(slug: string): Promise<string> {
  if (!docEntry(slug)) throw new Error(`unknown docs page ${slug}`);
  return readFile(path.join(process.cwd(), "content", "docs", `${slug}.md`), "utf8");
}
