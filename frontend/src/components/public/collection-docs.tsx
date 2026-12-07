import Link from "next/link";
import { FileText } from "lucide-react";
import { Callout } from "@/components/admin/shared";
import { A } from "@/components/public/refs";
import type { DocsState } from "@/lib/public/collection";
import { seg } from "@/lib/public/api";

/** The list of a collection's docs pages, beside (desktop) or above (mobile) the page being read. */
export function DocsNav({ collection, pages, current }: { collection: string; pages: { page: string; title: string }[]; current?: string }) {
  return (
    <nav aria-label="Collection docs" className="lg:sticky lg:top-24 lg:self-start">
      <p className="mb-2 hidden text-xs font-medium text-muted-foreground lg:block">Pages</p>
      <ul className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-1 lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0">
        {pages.map(p => {
          const active = p.page === current;
          return (
            <li key={p.page} className="shrink-0">
              <Link href={`/collections/${seg(collection)}/docs/${seg(p.page)}`} aria-current={active ? "page" : undefined}
                className={`flex items-start gap-2 rounded-md px-2.5 py-1.5 text-[13px] leading-5 transition-colors focus-visible:outline-2 focus-visible:outline-ring ${active ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"}`}>
                <FileText className="mt-0.5 size-3.5 shrink-0" aria-hidden />{p.title}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** What the Docs tab says when there is no page to show. */
export function DocsNotice({ state }: { state: DocsState }) {
  if (state.status === "unavailable") {
    return <Callout tone="warn" role="status">Collection docs are not available on this registry yet. They appear here once the registry serves them; see <Link href="/docs/collection-docs" className={A}>Collection docs</Link> for how publishers write them.</Callout>;
  }
  if (state.status === "error") return <Callout tone="bad" role="alert">Could not load this collection&apos;s docs. {state.error}</Callout>;
  return (
    <div className="rounded-xl border border-dashed border-border px-6 py-10 text-center">
      <p className="text-sm font-medium">No docs pages yet</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
        Publishers add guides by listing markdown pages under <code className="font-mono text-[13px]">docs:</code> in the collection&apos;s <code className="font-mono text-[13px]">collection.yaml</code> and pushing them with the CLI. <Link href="/docs/collection-docs" className={A}>How to write collection docs</Link>
      </p>
    </div>
  );
}
