import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "./logo";
import { HeaderSearch, NavLinks } from "./nav-links";
import { SearchBox } from "./search-box";
import { UserMenu, type HeaderUser } from "./user-menu";

/**
 * The public site's frame: the OpenDORE bar (mark, Collections / Docs / About, a compact resolve-or-search box, and
 * Sign in or the user's menu), then the page. The admin console is never linked from here.
 * `user`: who is signed in, from pages rendered on request; pages built ahead of time leave it out.
 */
export function PublicShell({ children, user }: { children: ReactNode; user?: HeaderUser }) {
  return (
    <div className="site flex min-h-svh flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:shadow">Skip to content</a>
      <header className="sticky top-0 z-20 border-b border-sidebar-border bg-sidebar/95 text-sidebar-foreground backdrop-blur supports-[backdrop-filter]:bg-sidebar/80">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-3 px-4 py-2 sm:gap-5 sm:px-6">
          <Link href="/" className="flex shrink-0 items-center gap-2 rounded-sm focus-visible:outline-2 focus-visible:outline-ring">
            <Logo className="size-7 shrink-0" />
            <span className="text-base font-semibold tracking-tight">OpenDORE</span>
          </Link>
          <NavLinks className="hidden sm:flex" />
          <div className="ml-auto flex items-center gap-2.5">
            <HeaderSearch><SearchBox compact /></HeaderSearch>
            <UserMenu user={user} />
          </div>
        </div>
        <div className="border-t border-sidebar-border/70 px-2.5 py-1 sm:hidden"><NavLinks /></div>
      </header>
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-4 py-8 sm:px-6">{children}</main>
      <footer className="border-t border-border/50">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-5 text-xs text-muted-foreground sm:px-6">
          <span className="flex items-center gap-2"><Logo className="size-4" /> OpenDORE · Open Digital Object Registry and Exchange</span>
          <span className="flex flex-wrap gap-x-4 gap-y-1">
            <Link href="/about" className="underline-offset-4 hover:underline">About</Link>
            <Link href="/docs" className="underline-offset-4 hover:underline">Docs</Link>
            <a href="https://broadinstitute.github.io/dapper/" target="_blank" rel="noopener noreferrer" className="underline-offset-4 hover:underline">DAPPER</a>
          </span>
        </div>
      </footer>
    </div>
  );
}
