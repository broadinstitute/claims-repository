"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { ChevronDown, Library, LogOut, Users } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

export type HeaderUser = { signedIn: true; email: string; name: string | null; bypass: boolean } | { signedIn: false };

function initials(user: { email: string; name: string | null }) {
  const source = user.name && user.name !== "Local development" ? user.name : user.email;
  const parts = source.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

/**
 * The header's right side: "Sign in", or the signed-in person's menu (My collections, Organizations, Sign out).
 * Pages rendered on request pass the user; pages built ahead of time leave it out and the menu asks /api/me.
 */
export function UserMenu({ user: given }: { user?: HeaderUser }) {
  const [user, setUser] = useState<HeaderUser | undefined>(given);
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const menuId = useId();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (given) { setUser(given); return; }
    let live = true;
    fetch("/api/me", { cache: "no-store" }).then(r => r.json()).then((body: HeaderUser) => { if (live) setUser(body); })
      .catch(() => { if (live) setUser({ signedIn: false }); });
    return () => { live = false; };
  }, [given]);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);

  useEffect(() => { setOpen(false); }, [pathname]);

  if (!user) return <span className="inline-block h-8 w-[4.5rem] rounded-md bg-muted/50" aria-hidden />;
  if (!user.signedIn) {
    if (pathname?.startsWith("/signin")) return <span className="inline-block h-8" aria-hidden />;
    const next = pathname && pathname !== "/" && !pathname.startsWith("/signin") ? `?next=${encodeURIComponent(pathname)}` : "";
    return (
      <Link href={`/signin${next}`}
        className="inline-flex h-8 items-center rounded-md border border-border bg-background px-3 text-[13px] font-medium shadow-xs transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
        Sign in
      </Link>
    );
  }

  const item = "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none";
  return (
    <div ref={root} className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} aria-controls={menuId} onClick={() => setOpen(o => !o)}
        className="flex h-8 items-center gap-2 rounded-md pr-1.5 pl-1 text-[13px] font-medium transition-colors hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-ring">
        <span className="grid size-6 place-items-center rounded-full bg-brand text-[10.5px] font-semibold text-brand-foreground">{initials(user)}</span>
        <span className="hidden max-w-36 truncate md:inline">{user.name && user.name !== "Local development" ? user.name : user.email}</span>
        <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden />
      </button>
      {open && (
        <div id={menuId} role="menu" className="absolute right-0 z-30 mt-1.5 w-64 rounded-lg border border-border bg-popover p-1.5 text-popover-foreground shadow-lg">
          <div className="border-b border-border/60 px-2.5 pt-1.5 pb-2.5">
            {user.name && <div className="truncate text-[13px] font-medium">{user.name}</div>}
            <div className="truncate text-xs text-muted-foreground">{user.email}</div>
            {user.bypass && <div className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">Sign-in bypassed (local development)</div>}
          </div>
          <div className="pt-1.5">
            <Link role="menuitem" href="/account#collections" className={item}><Library className="size-4 text-muted-foreground" aria-hidden />My collections</Link>
            <Link role="menuitem" href="/account#organizations" className={item}><Users className="size-4 text-muted-foreground" aria-hidden />Organizations</Link>
            {!user.bypass && (
              <button role="menuitem" type="button" className={item} onClick={() => { void signOut({ callbackUrl: "/" }); }}>
                <LogOut className="size-4 text-muted-foreground" aria-hidden />Sign out
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
