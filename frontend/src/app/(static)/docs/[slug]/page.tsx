import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Markdown } from "@/components/markdown";
import { DocsNav } from "@/components/public/docs-nav";
import { DOCS, docEntry, readDoc } from "@/lib/docs";
import { outline, splitTitle } from "@/lib/markdown";
import { publicApiBase, staticOrigin } from "@/lib/public/site";

// Built ahead of time from content/docs/<slug>.md; any other slug is a 404.
export const dynamic = "force-static";
export const dynamicParams = false;
export const generateStaticParams = () => DOCS.map(d => ({ slug: d.slug }));

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const entry = docEntry((await params).slug);
  return entry ? { title: `${entry.title} · Docs`, description: entry.summary } : {};
}

export default async function DocPage({ params }: Props) {
  const { slug } = await params;
  const entry = docEntry(slug);
  if (!entry) notFound();
  const { title, body } = splitTitle(await readDoc(slug));
  const sections = outline(body);
  const index = DOCS.findIndex(d => d.slug === slug);
  const previous = DOCS[index - 1];
  const next = DOCS[index + 1];

  return (
    <div className="grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-10 xl:grid-cols-[13rem_minmax(0,1fr)_11rem]">
      <DocsNav current={slug} />
      <article className="min-w-0 max-w-3xl">
        <header className="mb-6 border-b border-border/60 pb-5">
          <p className="text-xs font-medium text-brand">{entry.group === "Start" ? "Docs" : entry.group}</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight">{title ?? entry.title}</h1>
        </header>
        <Markdown values={{ api: publicApiBase(), site: staticOrigin() }}>{body}</Markdown>
        <nav aria-label="Previous and next" className="mt-12 grid gap-3 border-t border-border/60 pt-6 sm:grid-cols-2">
          {previous ? <Link href={`/docs/${previous.slug}`} className="group rounded-lg border border-border/60 p-3 hover:bg-accent/50">
            <span className="flex items-center gap-1 text-xs text-muted-foreground"><ArrowLeft className="size-3" aria-hidden />Previous</span>
            <span className="mt-0.5 block text-sm font-medium">{previous.title}</span>
          </Link> : <span />}
          {next && <Link href={`/docs/${next.slug}`} className="group rounded-lg border border-border/60 p-3 text-right hover:bg-accent/50">
            <span className="flex items-center justify-end gap-1 text-xs text-muted-foreground">Next<ArrowRight className="size-3" aria-hidden /></span>
            <span className="mt-0.5 block text-sm font-medium">{next.title}</span>
          </Link>}
        </nav>
      </article>
      {sections.length > 1 && (
        <nav aria-label="On this page" className="hidden xl:sticky xl:top-24 xl:block xl:self-start">
          <p className="mb-2 text-xs font-medium text-muted-foreground">On this page</p>
          <ul className="space-y-1.5 border-l border-border/60 text-[13px] leading-5">
            {sections.map(s => <li key={s.id}><a href={`#${s.id}`} className="-ml-px block border-l border-transparent pl-3 text-muted-foreground hover:border-foreground/40 hover:text-foreground">{s.text}</a></li>)}
          </ul>
        </nav>
      )}
    </div>
  );
}
