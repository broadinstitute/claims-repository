"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

/** A collection's tabs: Overview, Query, Docs, Releases. A pinned ?release carries over between them. */
export function CollectionTabs({ base, docsCount }: { base: string; docsCount: number | null }) {
  const path = usePathname() ?? base;
  const release = useSearchParams()?.get("release");
  const suffix = release ? `?${new URLSearchParams({ release })}` : "";
  const tabs = [
    { href: base, label: "Overview", current: path === base },
    { href: `${base}/query`, label: "Query", current: path.startsWith(`${base}/query`) },
    { href: `${base}/docs`, label: "Docs", count: docsCount, current: path.startsWith(`${base}/docs`) },
    { href: `${base}/releases`, label: "Releases", current: path.startsWith(`${base}/releases`) },
  ];
  return (
    <nav aria-label="Collection" className="-mx-4 overflow-x-auto overflow-y-hidden border-b border-border/70 px-4 sm:mx-0 sm:px-0">
      <ul className="flex min-w-max gap-1">
        {tabs.map(tab => (
          <li key={tab.label}>
            <Link href={`${tab.href}${tab.label === "Docs" ? "" : suffix}`} aria-current={tab.current ? "page" : undefined}
              className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${tab.current ? "border-brand text-foreground" : "border-transparent text-muted-foreground hover:border-border hover:text-foreground"}`}>
              {tab.label}
              {typeof tab.count === "number" && tab.count > 0 && <span className="rounded-full bg-muted px-1.5 text-[11px] tabular-nums text-muted-foreground">{tab.count}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
