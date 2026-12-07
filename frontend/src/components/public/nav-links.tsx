"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

const NAV = [
  { href: "/collections", label: "Collections" },
  { href: "/docs", label: "Docs" },
  { href: "/about", label: "About" },
];

/** The main navigation; the section the page belongs to is marked current. */
export function NavLinks({ className = "" }: { className?: string }) {
  const path = usePathname() ?? "/";
  return (
    <nav aria-label="Main" className={`flex gap-0.5 ${className}`}>
      {NAV.map(item => {
        const current = path === item.href || path.startsWith(`${item.href}/`);
        return (
          <Link key={item.href} href={item.href} aria-current={current ? "page" : undefined}
            className={`rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-2 focus-visible:outline-ring ${current ? "bg-sidebar-accent/70 text-foreground" : "text-muted-foreground"}`}>
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** The header's compact search, left out on the home page (its hero has the large one). */
export function HeaderSearch({ children }: { children: ReactNode }) {
  const path = usePathname() ?? "/";
  if (path === "/") return null;
  return <div className="hidden w-64 md:block">{children}</div>;
}
