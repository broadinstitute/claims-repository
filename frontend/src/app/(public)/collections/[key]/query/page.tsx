import type { Metadata } from "next";
import Link from "next/link";
import { Callout, Mono, Panel, Status } from "@/components/admin/shared";
import { ExampleTabs } from "@/components/public/example-tabs";
import { isObjectCollection, shownRelease } from "@/components/public/collection-sections";
import { attempt, Problem } from "@/components/public/problem";
import { A } from "@/components/public/refs";
import { PROSE_LINK } from "@/components/markdown";
import { CodeBlock } from "@/components/markdown";
import { getOrNull, seg, type CatalogQuery, type CollectionDetail, type QueryParam } from "@/lib/public/api";
import { loadCollection } from "@/lib/public/collection";
import { curlExample, exampleVariables, graphqlExample, paramSummary, restExample, shellQuote } from "@/lib/public/query-examples";
import { publicApiBase } from "@/lib/public/site";

type Props = { params: Promise<{ key: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: `Query · ${decodeURIComponent((await params).key)}` };
}

const notesOf = (notes: unknown): string[] => (Array.isArray(notes) ? notes : notes ? [notes] : []).map(n => (typeof n === "string" ? n : JSON.stringify(n)));

function ParamValues({ api, collection, p }: { api: string; collection: string; p: QueryParam }) {
  if (!p.dimension) return null;
  const sample = p.values?.sample ?? [];
  const all = `${api}/v1/collections/${seg(collection)}/dimensions/${seg(p.dimension)}`;
  return (
    <div className="mt-1.5 space-y-1">
      {sample.length > 0 && <div className="flex flex-wrap gap-1.5">
        {sample.slice(0, 8).map(s => <span key={s.value} className="inline-flex items-baseline gap-1.5 rounded-md border border-border/60 bg-muted/30 px-1.5 py-0.5 text-[11px]">
          <span className="font-mono">{s.value}</span>{s.label && s.label !== s.value && <span className="text-muted-foreground">{s.label}</span>}
        </span>)}
      </div>}
      <div className="text-[11px] text-muted-foreground">
        {typeof p.values?.count === "number" && <>{p.values.count} value{p.values.count === 1 ? "" : "s"} in this release · </>}
        <a href={all} target="_blank" rel="noopener noreferrer" className={A}>all values</a> · search with <Mono className="text-[11px]">?search=</Mono>
      </div>
    </div>
  );
}

function QueryPanel({ q, collection, api }: { q: CatalogQuery; collection: string; api: string }) {
  const params = Object.entries(q.params ?? {});
  const { variables, swapped } = exampleVariables(q);
  // A note about the catalog's own example is moot once the example here uses a value the release holds.
  const notes = notesOf(q.notes).filter(n => !(swapped.length && /example/i.test(n)));
  return (
    <section id={q.name} className="scroll-mt-24">
      <Panel title={q.name} description={q.description}>
        <div className="space-y-5 px-5 py-4">
          {params.length > 0 ? (
            <div>
              <h3 className="mb-1 text-xs font-medium text-muted-foreground">Parameters</h3>
              <dl className="divide-y divide-border/50 border-y border-border/50">
                {params.map(([name, p]) => (
                  <div key={name} className="grid gap-x-6 gap-y-1 py-2.5 sm:grid-cols-[15rem_minmax(0,1fr)]">
                    <dt className="min-w-0">
                      <span className="font-mono text-xs font-medium">{name}</span>
                      <span className="block font-mono text-[11px] text-muted-foreground">{paramSummary(p)}</span>
                    </dt>
                    <dd className="min-w-0 text-[13px] leading-5">
                      {p.description ?? (p.dimension ? `A ${p.dimension} of this collection.` : null)}
                      <ParamValues api={api} collection={collection} p={p} />
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : <p className="text-sm text-muted-foreground">This query takes no parameters.</p>}

          {(q.claims ?? []).length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="mr-1 text-muted-foreground">Claims served with each row</span>
              {q.claims!.map(k => <Status key={k}>{k}</Status>)}
            </div>
          )}
          {notes.map(n => <Callout key={n} tone="warn">{n}</Callout>)}

          <div className="space-y-2">
            <div className="text-xs text-muted-foreground">
              Example{swapped.length ? <> (the catalog&apos;s example {swapped.join(", ")} replaced with a value this release holds)</> : null}
            </div>
            <ExampleTabs examples={[
              { label: "GraphQL", content: <>
                <CodeBlock language="graphql" code={graphqlExample(collection, q.name, variables)} />
                <p className="-mt-2 text-[11px] leading-5 text-muted-foreground">Send it as <Mono className="text-[11px]">{`{"query": "…"}`}</Mono> to <Mono className="text-[11px]">POST {api}/v1/graphql</Mono>, or paste it into the GraphQL explorer at that address. The result is the JSON value at <Mono className="text-[11px]">data.runQuery</Mono>.</p>
              </> },
              { label: "REST", content: <CodeBlock language="http" code={restExample(collection, q.name, variables)} /> },
              { label: "curl", content: <CodeBlock language="bash" code={curlExample(api, collection, q.name, variables)} /> },
            ]} />
          </div>
        </div>
      </Panel>
    </section>
  );
}

/** Reads every object collection has, with or without query templates. */
function ObjectReads({ c, api }: { c: CollectionDetail; api: string }) {
  const { version, closed } = shownRelease(c);
  const classes = Object.keys(c.objects?.classes ?? {}).sort();
  const firstClass = classes.includes("ScientificAccount") ? "ScientificAccount" : classes[0] ?? "ScientificAccount";
  const reads: [string, string][] = [
    ["The collection, its releases and members by class", `curl ${shellQuote(`${api}/v1/collections/${c.id}`)}`],
    ...(version ? [["The release's state, objects and deposits", `curl ${shellQuote(`${api}/v1/collections/${c.id}/releases/${version}`)}`] as [string, string]] : []),
    ...(version && closed ? [[`The ids of the release's ${firstClass} objects, one per line`, `curl ${shellQuote(`${api}/v1/collections/${c.id}/releases/${version}/members?class=${firstClass}`)}`] as [string, string]] : []),
    [`List ${firstClass} objects (add q=<words> to search their text)`, `curl ${shellQuote(`${api}/v1/objects/search?class_name=${firstClass}&limit=20`)}`],
    ["One object by its id (the stored DAPPER document)", `curl ${shellQuote(`${api}/v1/objects/dapper:Claim.<digest>`)}`],
    ["Many objects at once", `curl -X POST ${shellQuote(`${api}/v1/objects:batchGet`)} \\\n  -H 'Content-Type: application/json' \\\n  -d '{"ids": ["dapper:Claim.<digest>", "dapper:Proposition.<digest>"]}'`],
  ];
  return (
    <Panel title="Read its objects" description="An objects collection serves its deposited DAPPER documents through the registry's object routes. These work for every objects collection.">
      <div className="space-y-4 px-5 py-4">
        {reads.map(([label, code]) => <div key={label}><div className="text-[13px] font-medium">{label}</div><CodeBlock language="bash" code={code} /></div>)}
      </div>
    </Panel>
  );
}

/** Query tab: the collection's query catalog as runnable examples (GraphQL runQuery, REST :run, curl). */
export default async function CollectionQuery({ params, searchParams }: Props) {
  const key = decodeURIComponent((await params).key);
  const release = one((await searchParams).release).slice(0, 100) || undefined;
  const api = publicApiBase();
  const [detail, catalog] = await Promise.all([
    loadCollection(key, release),
    attempt(() => getOrNull<{ queries: CatalogQuery[] }>(`collections/${seg(key)}/queries`, { release })),
  ]);
  const c = detail.ok ? detail.value : null;
  const queries = catalog.ok ? catalog.value?.queries ?? [] : [];
  const version = queries[0]?.release?.version ?? c?.release?.version ?? null;

  return <>
    <div className="max-w-3xl space-y-2 text-sm leading-6">
      <p>
        Every query runs against the {release ? <>release <Mono>{release}</Mono></> : version ? <>current release, <Mono>{version}</Mono>,</> : "current release"} unless the request names another with <Mono>release</Mono>.
        Send it to <code className="font-mono text-xs [overflow-wrap:anywhere]">POST {api}/v1/graphql</code> as <code className="font-mono text-xs">runQuery</code>, or to the REST route shown. Results are the same.
      </p>
      <p className="text-muted-foreground">
        The machine-readable catalog: <a href={`${api}/v1/collections/${seg(key)}/queries`} target="_blank" rel="noopener noreferrer" className={PROSE_LINK}>/v1/collections/{key}/queries</a>.
        How requests, rows and claim envelopes work: <Link href="/docs/querying" className={PROSE_LINK}>Querying</Link>. How to write a query: <Link href="/docs/query-templates" className={PROSE_LINK}>Writing query templates</Link>.
      </p>
    </div>

    {queries.length > 1 && (
      <nav aria-label="Queries" className="flex flex-wrap gap-1.5">
        {queries.map(q => <a key={q.name} href={`#${q.name}`} className="rounded-full border border-border bg-card px-3 py-1 font-mono text-xs hover:bg-accent">{q.name}</a>)}
      </nav>
    )}

    {!catalog.ok ? <Problem>{catalog.error}</Problem>
      : queries.length === 0 ? (c && isObjectCollection(c) ? null : <Callout>This collection defines no query yet.</Callout>)
      : <div className="space-y-6">{queries.map(q => <QueryPanel key={q.name} q={q} collection={key} api={api} />)}</div>}

    {c && isObjectCollection(c) && <ObjectReads c={c} api={api} />}
  </>;
}
