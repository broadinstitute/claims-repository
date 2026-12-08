// /llms.txt (llmstxt.org): a title, a one-paragraph summary, short notes, then sections of links: the general docs,
// the API's machine-readable descriptions, and each collection with its docs pages. Pure, so the tests build it.

export type LlmsDoc = { slug: string; title: string; summary: string };
export type LlmsCollection = { key: string; title: string; description?: string | null; docs: { page: string; title: string }[] };
export type LlmsInput = {
  site: string; api: string; docs: LlmsDoc[];
  /** null: the collections could not be read (the API is down or answered something else). */
  collections: LlmsCollection[] | null;
};

export const LLMS_TITLE = "OpenDORE";
export const LLMS_SUMMARY = "OpenDORE (Open Digital Object Registry and Exchange) is a registry of content-addressed DAPPER objects "
  + "(scientific accounts, claims, propositions, evidence, files and activities) organised into collections. Each collection "
  + "publishes numbered releases and declares the queries it answers, which anyone can run over REST or GraphQL.";

/** One line of link text or description: no line breaks, no brackets that would end a markdown link, bounded length. */
export function oneLine(value: unknown, max = 200): string {
  const text = String(value ?? "").replace(/[\r\n\t]+/g, " ").replace(/[[\]]/g, "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

const link = (title: string, url: string, note?: string | null) => {
  const n = note ? oneLine(note, 300) : "";
  return `- [${oneLine(title) || url}](${url})${n ? `: ${n}` : ""}`;
};

export function buildLlmsTxt({ site, api, docs, collections }: LlmsInput): string {
  const s = site.replace(/\/+$/, "");
  const a = api.replace(/\/+$/, "");
  const seg = encodeURIComponent;
  const lines: string[] = [
    `# ${LLMS_TITLE}`, "",
    `> ${LLMS_SUMMARY}`, "",
    "How to use it:",
    `- Read the query catalog first (${a}/v1/queries): it lists every collection's queries, their parameters, defaults and examples.`,
    `- Resolve dimension values (traits, libraries and so on) with ${a}/v1/collections/{collection}/dimensions/{dimension}?search=... before querying.`,
    `- Run a query with GraphQL runQuery (POST ${a}/v1/graphql) or REST (POST ${a}/v1/collections/{collection}/queries/{name}:run).`,
    `- Cite the \`dapper:\` ids a response returns, with the collection release it names; each id resolves at ${a}/v1/objects/{id}.`,
    "- Publish with the `odore` CLI (`odore login`, then `--org <organization>` on each publishing command); the website takes no uploads.",
    "",
    "## Docs", "",
    ...docs.map(d => link(d.title, `${s}/docs/${seg(d.slug)}`, d.summary)),
    "",
    "## API", "",
    link("Query catalog", `${a}/v1/queries`, "every collection's queries, parameters, defaults and examples (JSON)"),
    link("OpenAPI specification", `${a}/v1/openapi.yaml`, "every REST route"),
    link("Collections", `${a}/v1/collections`, "the registered collections (JSON)"),
    "",
  ];
  if (collections && collections.length) {
    lines.push("## Collections", "");
    for (const c of collections) {
      lines.push(link(c.title || c.key, `${s}/collections/${seg(c.key)}`, c.description));
      for (const page of c.docs) {
        lines.push(`${link(`${oneLine(c.title || c.key, 80)}: ${oneLine(page.title, 120)}`, `${s}/collections/${seg(c.key)}/docs/${seg(page.page)}`)}`);
      }
    }
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
