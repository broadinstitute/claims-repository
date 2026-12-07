"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Status, number, type Tone } from "@/components/admin/shared";
import type { MigrationState } from "@/lib/admin/api";

const TONE: Record<MigrationState, Tone> = {
  new: "neutral", planning: "info", planned: "neutral", applying: "info", applied: "good", failed: "bad", cancelled: "warn",
};

/** A run's state, and "stalled" when it is planning or applying but its process stopped. */
export function RunState({ state, stalled }: { state: MigrationState; stalled: boolean }) {
  return <span className="inline-flex flex-wrap gap-1.5">
    <Status tone={TONE[state] ?? "neutral"}>{state}</Status>
    {stalled && <Status tone="bad">stalled</Status>}
  </span>;
}

/** The DataTable look, for small fixed tables. */
export const TABLE = "w-full text-left text-sm [&_td]:px-4 [&_td]:py-3 [&_td]:align-top [&_th]:px-4 [&_th]:py-3 [&_th]:text-xs [&_th]:font-medium [&_th]:whitespace-nowrap [&_th]:text-muted-foreground [&_tr]:border-b [&_tr]:border-border/50 [&_tbody_tr:last-child]:border-0";

/** "same 12 · migrated 3 · …": labelled counts on one wrapping line. */
export function Counts({ items }: { items: [string, number | null | undefined][] }) {
  return <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
    {items.map(([label, n]) => <span key={label}><span className="text-muted-foreground">{label}</span> <span className="font-medium tabular-nums">{number(n)}</span></span>)}
  </div>;
}

/** "Claim 12, Proposition 3": counts by key, sorted by key; null when there are none. */
export const byKey = (counts: Record<string, number> | null | undefined) => {
  const entries = Object.entries(counts ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return entries.length ? entries.map(([k, n]) => `${k} ${number(n)}`).join(", ") : null;
};

/** A list of the first `initial` items, and a button to show the rest. `render` returns each <li>. */
export function Capped<T>({ items, initial, render, className }: { items: T[]; initial: number; render: (item: T, index: number) => ReactNode; className?: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, initial);
  return <>
    <ul className={className}>{shown.map(render)}</ul>
    {items.length > initial && <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setAll(v => !v)}>
      {all ? "Show fewer" : `Show all ${number(items.length)}`}
    </Button>}
  </>;
}
