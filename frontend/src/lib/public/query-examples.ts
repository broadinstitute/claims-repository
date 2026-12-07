import type { CatalogQuery, QueryParam } from "./api";

// Pure: the copyable examples a collection's Query tab shows for each catalog query (GraphQL runQuery, REST :run,
// curl), built from the catalog's own `run` block. Tested in tests/query-examples.test.ts.

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The sample values the catalog lists for a dimension parameter. */
const sampleOf = (p: QueryParam) => (p.values?.sample ?? []).filter(s => s && typeof s.value === "string");

/**
 * The variables an example runs with: the catalog's own example (run.rest.body.variables, else run.graphql's), else
 * each required parameter's default. A dimension value the catalog's sample shows is not in this release (and the
 * sample is the whole list) is swapped for the first value that is, so the example returns rows. `swapped` names
 * the parameters changed.
 */
export function exampleVariables(q: CatalogQuery): { variables: Record<string, unknown>; swapped: string[] } {
  const fromRun = q.run?.rest?.body?.variables ?? q.run?.graphql?.variables?.variables;
  const variables: Record<string, unknown> = isRecord(fromRun) ? { ...fromRun } : {};
  const params = q.params ?? {};
  if (!isRecord(fromRun)) {
    for (const [name, p] of Object.entries(params)) {
      if (p.required) variables[name] = p.default ?? sampleOf(p)[0]?.value ?? (p.type === "integer" || p.type === "number" ? 1 : "");
    }
  }
  const swapped: string[] = [];
  for (const [name, p] of Object.entries(params)) {
    const sample = sampleOf(p);
    if (!p.dimension || !sample.length || !(name in variables)) continue;
    const value = variables[name];
    const whole = typeof p.values?.count === "number" && p.values.count <= sample.length;
    const known = sample.some(s => s.value === value);
    if (!known && whole) {
      variables[name] = sample[0].value;
      swapped.push(name);
    }
  }
  return { variables, swapped };
}

/** A JSON value as a GraphQL input literal: object keys unquoted, strings JSON-escaped. */
export function graphqlLiteral(value: unknown, indent = ""): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return `[${value.map(v => graphqlLiteral(v, indent)).join(", ")}]`;
  if (isRecord(value)) {
    const entries = Object.entries(value).filter(([k]) => /^[_A-Za-z][_0-9A-Za-z]*$/.test(k));
    if (!entries.length) return "{}";
    const inner = `${indent}  `;
    return `{\n${entries.map(([k, v]) => `${inner}${k}: ${graphqlLiteral(v, inner)}`).join("\n")}\n${indent}}`;
  }
  return "null";
}

export function graphqlExample(collection: string, query: string, variables: Record<string, unknown>): string {
  return `query {
  runQuery(
    collection: ${JSON.stringify(collection)}
    query: ${JSON.stringify(query)}
    variables: ${graphqlLiteral(variables, "    ")}
  )
}`;
}

export const restPath = (collection: string, query: string) =>
  `/v1/collections/${encodeURIComponent(collection)}/queries/${encodeURIComponent(query)}:run`;

export function restExample(collection: string, query: string, variables: Record<string, unknown>): string {
  return `POST ${restPath(collection, query)}
Content-Type: application/json

${JSON.stringify({ variables }, null, 2)}`;
}

/** Single-quotes a string for a POSIX shell. */
export const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

export function curlExample(api: string, collection: string, query: string, variables: Record<string, unknown>): string {
  const body = JSON.stringify({ variables }, null, 2).split("\n").join("\n  ");
  return `curl -X POST ${shellQuote(`${api}${restPath(collection, query)}`)} \\
  -H 'Content-Type: application/json' \\
  -d ${shellQuote(body)}`;
}

/** A parameter's type line: "integer, default 20, 0 to 200" / "string, required". */
export function paramSummary(p: QueryParam): string {
  const parts = [p.type ?? "any"];
  if (p.required) parts.push("required");
  if (p.default !== undefined && p.default !== null) parts.push(`default ${JSON.stringify(p.default)}`);
  if (p.min !== undefined || p.max !== undefined) parts.push(`${p.min ?? "…"} to ${p.max ?? "…"}`);
  return parts.join(", ");
}
