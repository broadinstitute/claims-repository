import { DOCS } from "@/lib/docs";
import { get, seg, type CollectionSummary, type DocsIndex } from "@/lib/public/api";
import { buildLlmsTxt, type LlmsCollection } from "@/lib/public/llms";
import { publicApiBase, requestOrigin } from "@/lib/public/site";

// /llms.txt (llmstxt.org): what OpenDORE is, and links to its docs, the API's catalog and spec, and each
// collection's docs pages. Built on request from the registry; without the API it still lists the docs and the API.
export const dynamic = "force-dynamic";

async function collections(): Promise<LlmsCollection[] | null> {
  let list: CollectionSummary[];
  try {
    const body = await get<{ collections?: CollectionSummary[] }>("collections");
    if (!Array.isArray(body.collections)) return null;
    list = body.collections.filter(c => typeof c?.id === "string");
  } catch {
    return null;
  }
  // Each collection's docs on its own: one that fails (or an API without docs routes) leaves only that list empty.
  return Promise.all(list.map(async c => {
    let docs: LlmsCollection["docs"] = [];
    try {
      const index = await get<DocsIndex>(`collections/${seg(c.id)}/docs`);
      docs = (Array.isArray(index.pages) ? index.pages : []).filter(p => typeof p?.page === "string").map(p => ({ page: p.page, title: p.title || p.page }));
    } catch { /* no docs for this one */ }
    return { key: c.id, title: c.title, description: c.description, docs };
  }));
}

export async function GET() {
  const body = buildLlmsTxt({ site: await requestOrigin(), api: publicApiBase(), docs: DOCS, collections: await collections() });
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" } });
}
