"use client";

import Link from "next/link";
import { Star } from "lucide-react";
import { useState, useTransition } from "react";
import { setStar } from "@/app/(public)/collections/actions";
import { number } from "@/lib/public/ids";
import { optimisticStar, settleStar, type StarState } from "@/lib/public/stars";

const FRAME = "inline-flex h-8 items-center overflow-hidden rounded-md border border-border bg-background text-[13px] font-medium shadow-xs";
const PART = "inline-flex h-full items-center gap-1.5 px-2.5 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring";

/**
 * The collection header's Star button with its count. Signed in: pressing it shows the new state at once, asks the
 * server, then shows the server's answer (or puts the old state back and says why). Signed out: a link to sign in
 * that comes back here.
 */
export function StarButton({ collection, initial, signedIn, next }: { collection: string; initial: StarState; signedIn: boolean; next: string }) {
  const [state, setState] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const count = <span className="border-l border-border px-2.5 tabular-nums text-muted-foreground" aria-hidden>{number(state.stars)}</span>;

  if (!signedIn) {
    return (
      <Link href={`/signin?next=${encodeURIComponent(next)}`} className={`${FRAME} hover:bg-accent`} title="Sign in to star this collection"
        aria-label={`Sign in to star this collection (${number(state.stars)} ${state.stars === 1 ? "star" : "stars"})`}>
        <span className={PART}><Star className="size-3.5" aria-hidden />Star</span>{count}
      </Link>
    );
  }

  const press = () => {
    const before = state;
    const want = !before.starred;
    setError(null);
    setState(optimisticStar(before, want));
    start(async () => {
      let answer: Awaited<ReturnType<typeof setStar>>;
      try { answer = await setStar(collection, want); } catch { answer = { ok: false, message: "Could not reach the site. Try again." }; }
      if (answer.ok) setState(settleStar(before, answer.result));
      else { setState(before); setError(answer.message); }
    });
  };

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <span className={FRAME}>
        <button type="button" onClick={press} disabled={pending} aria-pressed={state.starred}
          className={`${PART} hover:bg-accent disabled:cursor-wait`}>
          <Star className={`size-3.5 ${state.starred ? "fill-brand-accent text-brand-accent" : ""}`} aria-hidden />
          {state.starred ? "Starred" : "Star"}
          <span className="sr-only">, {number(state.stars)} {state.stars === 1 ? "star" : "stars"}</span>
        </button>
        {count}
      </span>
      <span role="status" aria-live="polite" className="text-xs text-destructive">{error}</span>
    </span>
  );
}
