import Link from "next/link";
import type { ReactNode } from "react";
import { KeyValues, Status } from "@/components/admin/shared";
import type { Doc } from "@/lib/public/api";
import { classOf, curieLinks, isCurie, isDapperId, isHttpUrl, labelOf, objectHref, shortId, text, type Links, type LinksByCollection } from "@/lib/public/ids";

// Server-rendered building blocks for showing stored documents: dapper ids as internal links, other CURIEs as
// external links when (and only when) the API supplied an expansion, URLs as links, everything else as text.

/** What a page knows while rendering one document: the referenced objects it fetched, and the API's links. */
export type RefContext = { docs: Map<string, Doc>; asked: Set<string>; links?: Links | null; byCollection?: LinksByCollection | null };
export const emptyContext = (): RefContext => ({ docs: new Map(), asked: new Set() });

const clip = (value: string, max = 120) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);
export const A = "underline-offset-4 hover:underline";

/** A dapper id as a link to its object page: its class, then its label when the page fetched it, else the id. */
export function IdLink({ id, ctx, label }: { id: string; ctx?: RefContext; label?: string | null }) {
  const doc = ctx?.docs.get(id);
  const missing = !!ctx?.asked.has(id) && !doc;
  const name = label ?? labelOf(doc);
  return (
    <Link href={objectHref(id)} title={id} className="inline-flex max-w-full items-baseline gap-1.5 rounded-sm align-baseline hover:underline focus-visible:outline-2 focus-visible:outline-ring">
      <Status tone={missing ? "warn" : "neutral"}>{classOf(id)}{missing ? " · not stored" : ""}</Status>
      <span className={name ? "min-w-0 break-words text-xs" : "min-w-0 break-all font-mono text-xs"}>{name ? clip(name) : shortId(id)}</span>
    </Link>
  );
}

/** A CURIE: linked through the API's links map; each collection's link when they disagree; else plain text. */
export function Curie({ value, ctx }: { value: string; ctx?: RefContext }) {
  const targets = curieLinks(value, ctx?.links, ctx?.byCollection);
  if (!targets.length) return <span className="break-all font-mono text-xs">{value}</span>;
  if (targets.length === 1) {
    return <a href={targets[0].href} target="_blank" rel="noopener noreferrer" className={`break-all font-mono text-xs ${A}`} title={targets[0].href}>{value}</a>;
  }
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
      <span className="break-all font-mono text-xs">{value}</span>
      {targets.map(t => (
        <a key={t.href} href={t.href} target="_blank" rel="noopener noreferrer" title={t.href} className={`text-[11px] text-muted-foreground ${A}`}>as in {t.collection}</a>
      ))}
    </span>
  );
}

/** Any stored value. Lists and maps are laid out rather than dumped as JSON. */
export function Value({ value, ctx, depth = 0 }: { value: unknown; ctx?: RefContext; depth?: number }): ReactNode {
  if (isDapperId(value)) return <IdLink id={value} ctx={ctx} />;
  if (isHttpUrl(value)) return <a href={value} target="_blank" rel="noopener noreferrer" className={`break-all ${A}`}>{value}</a>;
  if (isCurie(value)) return <Curie value={value} ctx={ctx} />;
  if (typeof value === "string") return <span className="whitespace-pre-wrap break-words">{value}</span>;
  if (typeof value === "number" || typeof value === "boolean") return <span className="font-mono text-xs">{String(value)}</span>;
  if (value === null || value === undefined) return <span className="text-muted-foreground">null</span>;
  if (Array.isArray(value)) {
    if (!value.length) return <span className="text-muted-foreground">(empty list)</span>;
    return <ul className="space-y-1">{value.map((item, i) => <li key={i}><Value value={item} ctx={ctx} depth={depth + 1} /></li>)}</ul>;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Doc);
    if (!entries.length) return <span className="text-muted-foreground">(empty)</span>;
    if (depth > 4) return <pre className="overflow-auto whitespace-pre-wrap break-words font-mono text-[11px]">{JSON.stringify(value, null, 2)}</pre>;
    return <div className="rounded-md border border-border/50 p-2"><KeyValues rows={entries.map(([k, v]) => [k, <Value key={k} value={v} ctx={ctx} depth={depth + 1} />])} /></div>;
  }
  return <span>{String(value)}</span>;
}

/** Every slot of a stored document, in stored order, except the id and class (the page heading shows them). */
export function Slots({ document, ctx, skip = [] }: { document: Doc; ctx?: RefContext; skip?: string[] }) {
  const rows = Object.entries(document).filter(([slot]) => slot !== "id" && slot !== "class_name" && !skip.includes(slot));
  if (!rows.length) return <p className="text-sm text-muted-foreground">No other slot.</p>;
  return <KeyValues rows={rows.map(([slot, value]) => [slot, <Value key={slot} value={value} ctx={ctx} />])} />;
}

export function Prose({ children }: { children: ReactNode }) {
  return <p className="whitespace-pre-wrap break-words text-sm leading-6">{children}</p>;
}

/** A referenced object, or a dash. */
export function Ref({ id, ctx }: { id: unknown; ctx: RefContext }) {
  return isDapperId(id) ? <IdLink id={id} ctx={ctx} /> : text(id) ? <Value value={id} ctx={ctx} /> : <span className="text-muted-foreground">—</span>;
}
