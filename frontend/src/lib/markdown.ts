// Pure helpers for the one markdown renderer (src/components/markdown.tsx), shared by the general docs and the
// collection docs pages, and tested in tests/markdown.test.ts.

export type Placeholders = { api: string; site: string; collection?: string };

/**
 * Replaces `{{api}}`, `{{site}}` and `{{collection}}` (spaces inside the braces allowed) with their values, in prose
 * and code alike. `\{{name}}` is an escape: it becomes the literal `{{name}}`, for pages that document the
 * placeholders themselves. An unknown name, or `{{collection}}` outside a collection, is left as written.
 */
export function fillPlaceholders(markdown: string, values: Placeholders): string {
  return markdown.replace(/(\\?)\{\{\s*([a-z]+)\s*\}\}/g, (whole, escape: string, name: string) => {
    if (escape) return whole.slice(1);
    const value = (values as Record<string, string | undefined>)[name];
    return typeof value === "string" ? value : whole;
  });
}

/**
 * The only link targets markdown may carry: http(s) URLs, site-relative paths, and in-page anchors. Everything
 * else (javascript:, data:, mailto:, protocol-relative //host, backslash tricks) becomes "", which the renderer
 * shows as plain text.
 */
export function safeHref(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  const url = raw.trim();
  if (!url || /[\u0000-\u001f\\]/.test(url)) return "";
  if (url.startsWith("#")) return url;
  if (url.startsWith("/")) return url.startsWith("//") ? "" : url;
  if (/^https?:\/\//i.test(url)) {
    try { return new URL(url).protocol.startsWith("http") ? url : ""; } catch { return ""; }
  }
  // A relative path such as `guide` or `../docs/x`: no scheme before the first slash, ? or #.
  if (/^[^:/?#]+(?:[/?#]|$)/.test(url) && !/^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
  return "";
}

/** Whether a safe href leaves this site (it then opens in a new tab). */
export const isExternal = (href: string) => /^https?:\/\//i.test(href);

/** A heading's anchor: lower case, every run of other characters a single `-`, trimmed. "Query examples" -> "query-examples". */
export function slugify(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** The first `# Title` of a page, and the page without it (the page heading shows the title). */
export function splitTitle(markdown: string): { title: string | null; body: string } {
  const match = /^\s*#\s+(.+?)\s*#*\s*(?:\r?\n|$)/.exec(markdown);
  if (!match) return { title: null, body: markdown };
  return { title: match[1].trim(), body: markdown.slice(match[0].length) };
}

/** The `##` headings of a page, for an "On this page" list (outside fenced code). */
export function outline(markdown: string): { id: string; text: string }[] {
  const out: { id: string; text: string }[] = [];
  let fenced = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const m = /^##\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) {
      const text = plainText(m[1]);
      out.push({ id: slugify(text), text });
    }
  }
  return out;
}

/** Inline markdown reduced to its text: `code`, **bold**, _em_ and [links](...) lose their markup. */
export function plainText(inline: string): string {
  return inline.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*_~]/g, "").trim();
}
