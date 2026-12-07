import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Callout, PageHeading, Panel, Status } from "@/components/admin/shared";
import { attempt, Problem } from "@/components/public/problem";
import { A } from "@/components/public/refs";
import { SearchBox } from "@/components/public/search-box";
import { get, type ObjectPage } from "@/lib/public/api";
import { number, objectHref, plural, resolveInput, shortId } from "@/lib/public/ids";

export const metadata: Metadata = { title: "Search" };

const PAGE_SIZE = 25;
// Common DAPPER classes, offered as filters. Any class name works in the URL (?class=...).
const CLASSES = ["ScientificAccount", "Claim", "Proposition", "EvidenceItem", "Publication", "File", "Activity", "KnowledgeGap", "Question", "ValueLocator", "ClaimScore", "ResultCollection"];
const CLASS_NAME = /^[A-Za-z]{1,64}$/;

type Params = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

function href(q: string, cls: string, page = 1) {
  const p = new URLSearchParams();
  if (q) p.set("q", q);
  if (cls) p.set("class", cls);
  if (page > 1) p.set("page", String(page));
  const s = p.toString();
  return s ? `/search?${s}` : "/search";
}

export default async function SearchPage({ searchParams }: { searchParams: Params }) {
  const params = await searchParams;
  const q = one(params.q).trim().slice(0, 300);
  const rawClass = one(params.class).trim();
  const cls = CLASS_NAME.test(rawClass) ? rawClass : "";
  const page = Math.max(1, Math.min(10_000, Number(one(params.page)) || 1));

  // An id (or a URL ending in one) is resolved, not searched.
  const id = resolveInput(q);
  if (id) redirect(objectHref(id));

  const offset = (page - 1) * PAGE_SIZE;
  const browsing = !q;
  const result = !q && !cls ? null : await attempt(() => browsing
    ? get<ObjectPage>("objects", { class_name: cls, limit: PAGE_SIZE, offset })
    : get<ObjectPage>("objects/search", { q, class_name: cls || undefined, limit: PAGE_SIZE, offset }));

  return <>
    <PageHeading title={q ? `Search: ${q}` : cls ? `${cls} objects` : "Search"}
      subtitle="Paste a dapper id to open it, or search the names, statements and descriptions of stored objects. Every word must begin a word of the text." />
    <SearchBox defaultValue={q} className="max-w-2xl" />
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="mr-1 text-muted-foreground">Class</span>
      <Link href={href(q, "")} aria-current={!cls ? "true" : undefined} className={`rounded-md border px-2 py-0.5 ${!cls ? "border-foreground/40 bg-card font-medium" : "border-border/50 text-muted-foreground hover:text-foreground"}`}>Any</Link>
      {[...new Set([...CLASSES, ...(cls ? [cls] : [])])].map(c => (
        <Link key={c} href={href(q, c)} aria-current={cls === c ? "true" : undefined}
          className={`rounded-md border px-2 py-0.5 ${cls === c ? "border-foreground/40 bg-card font-medium" : "border-border/50 text-muted-foreground hover:text-foreground"}`}>{c}</Link>
      ))}
    </div>

    {!result ? <p className="text-sm text-muted-foreground">Type words to search for, or pick a class to browse it.</p>
      : !result.ok ? <Problem>{result.error}</Problem>
      : <Results data={result.value} page={page} q={q} cls={cls} />}
  </>;
}

function Results({ data, page, q, cls }: { data: ObjectPage; page: number; q: string; cls: string }) {
  const pages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
  return (
    <Panel title={data.total_capped ? `More than ${number(data.total)} results` : plural(data.total, "result")}
      description={q ? "Ordered by id. A text search counts at most its cap of matches; narrow it with more words or a class." : "Ordered by id."}>
      {data.objects.length === 0 ? <p className="px-5 py-8 text-sm text-muted-foreground">Nothing matches.</p> : (
        <ul className="divide-y divide-border/50">
          {data.objects.map(o => (
            <li key={o.id}>
              <Link href={objectHref(o.id)} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-5 py-3 transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring">
                <Status>{o.class_name}</Status>
                <span className="min-w-[14rem] flex-1 break-words text-sm">{o.label ?? <span className="text-muted-foreground">No label</span>}</span>
                <span className="font-mono text-[11px] text-muted-foreground" title={o.id}>{shortId(o.id)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 px-5 py-3 text-xs text-muted-foreground">
          <span>Page {number(page)} of {number(pages)}</span>
          <span className="flex gap-3">
            {page > 1 ? <Link href={href(q, cls, page - 1)} className={A}>Previous</Link> : <span aria-disabled>Previous</span>}
            {page < pages ? <Link href={href(q, cls, page + 1)} className={A}>Next</Link> : <span aria-disabled>Next</span>}
          </span>
        </div>
      )}
      {!q && cls && data.total === 0 && <div className="px-5 pb-4"><Callout>No stored object has the class {cls}.</Callout></div>}
    </Panel>
  );
}
