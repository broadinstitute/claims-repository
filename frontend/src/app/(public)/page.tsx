import Link from "next/link";
import { ArrowRight, BookOpen, Terminal } from "lucide-react";
import { CollectionCards, TrendingRow } from "@/components/public/collections";
import { Acronym, Logo } from "@/components/public/logo";
import { attempt, Problem } from "@/components/public/problem";
import { A } from "@/components/public/refs";
import { SearchBox } from "@/components/public/search-box";
import { get, type CollectionSummary, type ObjectPage } from "@/lib/public/api";
import { number } from "@/lib/public/ids";
import { readTrending, type Trending } from "@/lib/public/stars";

const GALLERY_SIZE = 6;

/** This week's trending collections (contract C), or null: an API without the route, an error or a body of another
 * shape leaves the row out without a notice. */
async function trending(): Promise<Trending | null> {
  try {
    return readTrending(await get<unknown>("collections/trending", { days: 7, limit: 6 }));
  } catch {
    return null;
  }
}

/** What OpenDORE gives you, under the opening. */
const MEANING: { term: string; text: string }[] = [
  { term: "Claims, not just files",
    text: "Capture what your data actually shows, together with the evidence, source files and analysis that back it up." },
  { term: "Ids you can trust",
    text: "Each id is computed from the content itself. The same claim gets the same id wherever it is made; change a word " +
      "and it becomes a new object, so a citation always points to exactly what was cited." },
  { term: "Open by design",
    text: "Built on DAPPER, an open schema for scientific claims and their provenance. Publish collections in numbered " +
      "releases and query them over REST or GraphQL." },
];

export default async function Home() {
  // Independent reads: the search box renders even when the API is down or slow.
  const [collections, objects, hot] = await Promise.all([
    attempt(() => get<{ collections: CollectionSummary[] }>("collections")),
    attempt(() => get<ObjectPage>("objects", { limit: 1 })),
    trending(),
  ]);
  const all = collections.ok ? collections.value.collections : [];
  return <>
    <section className="relative -mx-4 -mt-8 overflow-hidden px-4 pt-14 pb-10 sm:-mx-6 sm:px-6 sm:pt-20 sm:pb-14">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,color-mix(in_oklab,var(--brand)_13%,transparent),transparent_65%)]" />
      <div className="relative mx-auto flex max-w-3xl flex-col items-center text-center">
        <Logo className="size-20 sm:size-24" title="OpenDORE" />
        <h1 className="mt-5 text-4xl font-semibold tracking-tight sm:text-5xl">OpenDORE</h1>
        <p className="mt-2 text-base text-muted-foreground sm:text-lg"><Acronym /></p>
        <p className="mt-6 max-w-2xl text-xl leading-8 font-medium tracking-tight sm:text-2xl sm:leading-9">
          Turn your data into scientific claims that last.
        </p>
        <p className="mt-3 max-w-2xl text-[15px] leading-7 text-muted-foreground">
          Every claim, with the evidence behind it, becomes a persistent digital object: a content&#8209;addressed{" "}
          <a href="https://broadinstitute.github.io/dapper/" target="_blank" rel="noopener noreferrer" className={A}>DAPPER</a>{" "}
          object whose id is its fingerprint. Publish once, and anyone can find it, cite it and query it, knowing it will
          never quietly change.
        </p>
        <SearchBox large className="mt-8 w-full max-w-2xl" />
        <p className="mt-3 text-xs text-muted-foreground">
          {objects.ok ? <>{number(objects.value.total)} objects stored · </> : null}
          Try <Link href="/search?class=ScientificAccount" className={A}>ScientificAccount</Link>, <Link href="/search?class=Claim" className={A}>Claim</Link> or <Link href="/search?q=diabetes" className={A}>diabetes</Link>
        </p>
      </div>
    </section>

    <section aria-label="Why OpenDORE" className="grid gap-4 pb-6 sm:grid-cols-3">
      {MEANING.map(m => (
        <div key={m.term} className="rounded-xl border border-border/60 bg-card p-5">
          <h2 className="text-sm font-semibold">{m.term}</h2>
          <p className="mt-1.5 text-sm leading-6 text-muted-foreground">{m.text}</p>
        </div>
      ))}
    </section>

    {hot && hot.collections.length > 0 && <div className="pt-4"><TrendingRow window={hot.window_days} collections={hot.collections} /></div>}

    <section aria-labelledby="collections-heading" className="space-y-4 pt-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="collections-heading" className="text-xl font-semibold tracking-tight">Collections</h2>
          <p className="mt-1 text-sm text-muted-foreground">Each collection groups its objects, publishes numbered releases and documents how to query it.</p>
        </div>
        {all.length > 0 && <Link href="/collections" className={`inline-flex items-center gap-1 text-sm font-medium ${A}`}>All collections<ArrowRight className="size-3.5" aria-hidden /></Link>}
      </div>
      {collections.ok ? <CollectionCards collections={all.slice(0, GALLERY_SIZE)} /> : <Problem>{collections.error}</Problem>}
    </section>

    <section aria-labelledby="publish-heading" className="mt-4 rounded-xl border border-border/60 bg-sidebar/60 p-6 sm:p-7">
      <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
        <div className="max-w-2xl">
          <h2 id="publish-heading" className="text-lg font-semibold tracking-tight">Publish your own</h2>
          <p className="mt-1.5 text-sm leading-6 text-muted-foreground">
            Sign in with Google, then publish a collection for your organization from the <code className="font-mono text-[13px]">odore</code> CLI.
            Write its claim templates and queries once; anyone can query it here, through REST or GraphQL.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Link href="/docs/getting-started" className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow-xs hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring">
            <BookOpen className="size-4" aria-hidden />Getting started
          </Link>
          <Link href="/docs/cli" className="inline-flex h-9 items-center gap-2 rounded-md border border-border bg-background px-4 text-sm font-medium shadow-xs hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring">
            <Terminal className="size-4" aria-hidden />The CLI
          </Link>
        </div>
      </div>
    </section>
  </>;
}
