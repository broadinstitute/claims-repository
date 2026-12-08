import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BookOpen, Search, Upload } from "lucide-react";
import { DocsNav } from "@/components/public/docs-nav";
import { DOCS } from "@/lib/docs";

export const dynamic = "force-static";
export const metadata: Metadata = {
  title: "Docs",
  description: "How to use OpenDORE: the odore CLI, organizations, querying with REST and GraphQL, and writing claim templates, query templates and collection docs.",
};

const GROUPS = [
  { group: "Start", icon: BookOpen, intro: "Browse objects or publish your first collection." },
  { group: "Publish", icon: Upload, intro: "Install the CLI and prepare your collection for publication." },
  { group: "Query", icon: Search, intro: "Find and retrieve results through REST or GraphQL." },
] as const;

export default function DocsIndex() {
  return (
    <div className="grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-10">
      <DocsNav />
      <div className="min-w-0 space-y-8">
        <header className="max-w-3xl">
          <h1 className="text-3xl font-semibold tracking-tight">Docs</h1>
          <p className="mt-2 text-[15px] leading-7 text-muted-foreground">
            Publish data and claims with the <code className="font-mono text-[13px]">odore</code> command-line tool,
            then browse and query them on the website or through the API. For instructions specific to a collection, open its Docs tab.
          </p>
        </header>

        <aside role="note" className="max-w-3xl rounded-lg border border-brand/25 bg-brand/5 px-4 py-3 text-sm leading-6">
          <Link href="/collections/pigean/docs/guide" className="font-medium text-brand underline decoration-brand/30 underline-offset-4 hover:decoration-current">PIGEAN results guide</Link>:
          interpreting and querying results from the PIGEAN collection.
        </aside>

        {GROUPS.map(({ group, icon: Icon, intro }) => (
          <section key={group} aria-labelledby={`group-${group}`} className="space-y-3">
            <div>
              <h2 id={`group-${group}`} className="flex items-center gap-2 text-lg font-semibold tracking-tight"><Icon className="size-4 text-brand" aria-hidden />{group}</h2>
              <p className="mt-0.5 text-sm text-muted-foreground">{intro}</p>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2">
              {DOCS.filter(d => d.group === group).map(d => (
                <li key={d.slug}>
                  <Link href={`/docs/${d.slug}`} className="group flex h-full flex-col rounded-xl border border-border/60 bg-card p-4 transition-[border-color,box-shadow] hover:border-brand/40 hover:shadow-sm focus-visible:outline-2 focus-visible:outline-ring">
                    <span className="flex items-center justify-between gap-2 font-medium">{d.title}<ArrowRight className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden /></span>
                    <span className="mt-1 text-sm leading-6 text-muted-foreground">{d.summary}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
