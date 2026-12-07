import { Search } from "lucide-react";

/** One box for both jobs: a dapper id (or a URL ending in one) opens that object; anything else is a text search.
 * A plain GET form, so it works without JavaScript. `size`: compact (the header), regular, or large (the home hero). */
export function SearchBox({ compact = false, large = false, defaultValue = "", className = "" }: { compact?: boolean; large?: boolean; defaultValue?: string; className?: string }) {
  const id = compact ? "q-compact" : large ? "q-hero" : "q";
  const height = compact ? "h-8 text-[13px]" : large ? "h-12 text-base" : "h-10 text-sm";
  return (
    <form action="/search" method="get" role="search" className={`flex gap-2 ${className}`}>
      <label htmlFor={id} className="sr-only">Resolve a dapper id or search the registry</label>
      <div className="relative min-w-0 flex-1">
        <Search className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted-foreground ${large ? "left-3.5 size-5" : "left-2.5 size-4"}`} aria-hidden />
        <input id={id} name="q" type="search" defaultValue={defaultValue} autoComplete="off" spellCheck={false} maxLength={300}
          placeholder={compact ? "Id or search" : large ? "Search claims, accounts and objects, or paste a dapper: id" : "dapper:Claim.… or words to search for"}
          className={`w-full min-w-0 rounded-md border border-input bg-card pr-3 shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 ${large ? "rounded-lg pl-11" : "pl-8"} ${height}`} />
      </div>
      {!compact && <button type="submit" className={`rounded-md bg-primary font-medium text-primary-foreground shadow-xs hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring ${large ? "h-12 rounded-lg px-6 text-base" : "h-10 px-4 text-sm"}`}>{large ? "Search" : "Go"}</button>}
    </form>
  );
}
