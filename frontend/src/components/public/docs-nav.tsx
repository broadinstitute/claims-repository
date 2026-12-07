import Link from "next/link";
import { DOCS } from "@/lib/docs";

const GROUPS = ["Start", "Publish", "Query"] as const;

/** The general docs' sidebar (desktop) or a collapsible list (mobile). */
export function DocsNav({ current }: { current?: string }) {
  const list = (
    <div className="space-y-5">
      <Link href="/docs" aria-current={!current ? "page" : undefined} className={`block rounded-md px-2.5 py-1.5 text-[13px] ${!current ? "bg-accent font-medium" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"}`}>Overview</Link>
      {GROUPS.map(group => (
        <div key={group}>
          <p className="mb-1 px-2.5 text-[11px] font-medium tracking-wide text-muted-foreground/80 uppercase">{group}</p>
          <ul className="space-y-0.5">
            {DOCS.filter(d => d.group === group).map(d => (
              <li key={d.slug}>
                <Link href={`/docs/${d.slug}`} aria-current={d.slug === current ? "page" : undefined}
                  className={`block rounded-md px-2.5 py-1.5 text-[13px] leading-5 transition-colors focus-visible:outline-2 focus-visible:outline-ring ${d.slug === current ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"}`}>
                  {d.title}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
  return (
    <nav aria-label="Docs" className="lg:sticky lg:top-24 lg:self-start">
      <div className="hidden lg:block">{list}</div>
      <details className="rounded-lg border border-border/60 bg-card px-3 py-2 lg:hidden">
        <summary className="cursor-pointer text-sm font-medium">All docs pages</summary>
        <div className="pt-3 pb-1">{list}</div>
      </details>
    </nav>
  );
}
