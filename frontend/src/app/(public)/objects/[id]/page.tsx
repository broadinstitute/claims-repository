import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Callout, CopyButton, Json, KeyValues, Mono, PageHeading, Panel, Status } from "@/components/admin/shared";
import { AccountView, loadAccount, missingOf } from "@/components/public/account";
import { LineageView } from "@/components/public/lineage";
import { attempt, Problem } from "@/components/public/problem";
import { A, emptyContext, Slots, Value, type RefContext } from "@/components/public/refs";
import { get, getMany, getObject, seg, type Doc, type Lineage } from "@/lib/public/api";
import { classOf, idList, idParam, splitPresented, type CollectionRef, isHttpUrl, labelOf, number, plural, questionOf, referencedIds, shortId, text } from "@/lib/public/ids";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const id = idParam((await params).id);
  return { title: id ? `${classOf(id)} ${shortId(id)}` : "Object" };
}

function heading(className: string, doc: Doc, ctx: RefContext) {
  if (className === "ScientificAccount") {
    const q = questionOf(doc);
    const question = q ? ctx.docs.get(q) : undefined;
    return text(doc.name) ?? text(question?.text) ?? text(question?.gap_description) ?? "Scientific account";
  }
  return labelOf(doc) ?? className;
}

function Collections({ collections }: { collections: CollectionRef[] | undefined }) {
  if (collections === undefined) return <p className="text-sm text-muted-foreground">The registry does not report which collections hold objects yet.</p>;
  if (!collections.length) return <p className="text-sm text-muted-foreground">No collection release holds this object. It is stored in the registry on its own, for example as part of a deposit.</p>;
  return (
    <ul className="space-y-1.5 text-sm">
      {collections.map(c => <li key={`${c.key}-${c.version ?? ""}`} className="flex flex-wrap items-baseline gap-x-2">
        <Link href={`/collections/${seg(c.key)}${c.version ? `?release=${seg(c.version)}` : ""}`} className={`font-medium ${A}`}>{c.title || c.key}</Link>
        {c.title && <span className="font-mono text-xs text-muted-foreground">{c.key}</span>}
        {c.version && <span className="text-xs text-muted-foreground">release <span className="font-mono">{c.version}</span></span>}
      </li>)}
    </ul>
  );
}

/** A few class-specific lines above the full slot list, for the classes people land on most. */
function Summary({ className, doc, ctx }: { className: string; doc: Doc; ctx: RefContext }) {
  const rows: [string, ReactNode][] = [];
  if (className === "Claim") {
    const pid = idList(doc.proposition)[0];
    const proposition = pid ? ctx.docs.get(pid) : undefined;
    if (text(proposition?.statement)) rows.push(["Proposition", <span key="p" className="text-sm">{text(proposition?.statement)}</span>]);
    if (text(doc.direction)) rows.push(["Direction", <Status key="d" tone={doc.direction === "SUPPORTS" ? "good" : doc.direction === "REFUTES" || doc.direction === "CONTRADICTS" ? "bad" : "neutral"}>{text(doc.direction)}</Status>]);
    rows.push(["Evidence", plural(idList(doc.has_evidence).length, "item")]);
  }
  if (className === "Proposition" && typeof doc.relation === "string") {
    rows.push(["Triple", <span key="t" className="inline-flex flex-wrap items-baseline gap-x-2 text-xs">
      <Value value={doc.subject_entity} ctx={ctx} /><span className="font-mono text-muted-foreground">—</span><Value value={doc.relation} ctx={ctx} /><span className="font-mono text-muted-foreground">→</span><Value value={doc.object_entity} ctx={ctx} />
    </span>]);
  }
  if (className === "File" && isHttpUrl(doc.location)) rows.push(["Download", <a key="l" href={doc.location} target="_blank" rel="noopener noreferrer" className={`break-all ${A}`}>{doc.location}</a>]);
  return rows.length ? <KeyValues rows={rows} /> : null;
}

export default async function ObjectPage({ params }: Props) {
  const raw = (await params).id;
  const id = idParam(raw);
  if (!id) return <>
    <PageHeading title="Not a dapper id" />
    <Callout tone="warn" role="status">A dapper id has the form <Mono>dapper:Class.digest</Mono>. This page was asked for <Mono>{decodeURIComponent(raw).slice(0, 300)}</Mono>.</Callout>
  </>;
  const className = classOf(id);

  const [found, lineage] = await Promise.all([attempt(() => getObject(id)), attempt(() => get<Lineage>(`objects/${seg(id)}/lineage`))]);
  const head = <PageHeading title={className} subtitle={<span className="inline-flex flex-wrap items-center gap-3"><Mono>{id}</Mono><CopyButton text={id} label="Copy id" /></span>} />;
  if (!found.ok) return <>{head}<Problem>{found.error}</Problem></>;
  const result = found.value;
  if (result.kind === "missing") return <>{head}<Callout tone="warn" role="status">Not in this registry. {result.detail}</Callout></>;
  if (result.kind === "elsewhere") return <>{head}<Callout role="status">
    This id is held by another service, not copied into this registry.{" "}
    {isHttpUrl(result.location) ? <a href={result.location} target="_blank" rel="noopener noreferrer" className={`break-all ${A}`}>Open it there</a> : null}
  </Callout></>;

  const presented = splitPresented(result.document);
  const stored = presented.stored;
  const storedClass = text(stored.class_name) ?? className;
  // Referenced objects, for labels and "not stored" flags. Only this object's own CURIEs get its links: an expansion
  // belongs to the collections holding the object that uses the CURIE, so nested documents are shown without them.
  const ctx: RefContext = { ...emptyContext(), links: presented.links, byCollection: presented.byCollection };
  const nested: RefContext = { docs: ctx.docs, asked: ctx.asked };
  const refs = referencedIds(stored, id);
  const loaded = await attempt(async () => {
    if (storedClass === "ScientificAccount") { await loadAccount(stored, nested); return; }
    refs.forEach(r => ctx.asked.add(r));
    for (const [rid, doc] of await getMany(refs)) ctx.docs.set(rid, doc);
  });
  // Labels for the lineage's objects that this page has not read yet (one batch read, at most 500 nodes).
  const lineageDocs = new Map(ctx.docs);
  if (lineage.ok) {
    const unread = lineage.value.nodes.map(n => n.id).filter(n => n !== id && !ctx.asked.has(n));
    const more = await attempt(() => getMany(unread));
    if (more.ok) for (const [rid, doc] of more.value) lineageDocs.set(rid, doc);
  }
  const missing = loaded.ok ? missingOf(ctx).filter(m => storedClass !== "ScientificAccount" || m !== id) : [];
  const title = heading(storedClass, stored, ctx);

  return <>
    <PageHeading title={title} subtitle={<span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      <Status>{storedClass}</Status><Mono>{id}</Mono><CopyButton text={id} label="Copy id" />
    </span>} />
    {!loaded.ok && <Problem>Referenced objects could not be read, so their labels are missing. {loaded.error}</Problem>}
    {missing.length > 0 && <Callout tone="warn" role="status">
      {plural(missing.length, "object")} this {storedClass} points at {missing.length === 1 ? "is" : "are"} not stored in this registry: {missing.slice(0, 8).map(shortId).join(", ")}{missing.length > 8 ? ", …" : ""}.
    </Callout>}

    {storedClass === "ScientificAccount" ? <AccountView account={stored} ctx={nested} /> : (
      <Panel padded title="Document" description="Every slot of the stored object. Dapper ids open their object; other identifiers link out only where a collection holding this object says how to expand them.">
        <div className="space-y-4">
          <Summary className={storedClass} doc={stored} ctx={ctx} />
          <Slots document={stored} ctx={ctx} />
        </div>
      </Panel>
    )}
    {storedClass === "ScientificAccount" && <details className="rounded-lg border border-border/50 bg-card">
      <summary className="cursor-pointer px-5 py-4 text-base font-semibold tracking-tight">Every slot of the account</summary>
      <div className="border-t border-border/50 px-5 py-4"><Slots document={stored} ctx={ctx} /></div>
    </details>}

    <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Panel padded title="Lineage" description="What this object references, followed up to three steps, and what references it.">
        {lineage.ok ? <LineageView data={lineage.value} docs={lineageDocs} /> : <Problem>{lineage.error}</Problem>}
      </Panel>
      <div className="space-y-6">
        <Panel padded title="Collections" description="Collection releases that hold this object.">
          <Collections collections={presented.collections} />
        </Panel>
        <Panel padded title="Identifier">
          <KeyValues rows={[
            ["Class", <Mono key="c">{storedClass}</Mono>],
            ["Digest", <Mono key="d">{id.slice(id.indexOf(".") + 1)}</Mono>],
            ["References", number(refs.length)],
          ]} />
          <p className="mt-3 text-xs leading-5 text-muted-foreground">The digest is computed from the object&apos;s content, so this id names exactly this document wherever it is stored.</p>
        </Panel>
      </div>
    </div>

    <details className="rounded-lg border border-border/50 bg-card">
      <summary className="cursor-pointer px-5 py-4 text-sm font-semibold">Stored JSON</summary>
      <div className="border-t border-border/50 p-4"><Json value={stored} /></div>
    </details>
  </>;
}
