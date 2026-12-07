import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Markdown } from "@/components/markdown";
import { DocsNav, DocsNotice } from "@/components/public/collection-docs";
import { Problem } from "@/components/public/problem";
import { DOCS_PAGE, loadDocsIndex, loadDocsPage } from "@/lib/public/collection";
import { splitTitle } from "@/lib/markdown";
import { publicApiBase, requestOrigin } from "@/lib/public/site";

type Props = { params: Promise<{ key: string; page: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { key, page } = await params;
  const docs = await loadDocsIndex(decodeURIComponent(key));
  const title = docs.status === "ok" ? docs.pages.find(p => p.page === page)?.title : undefined;
  return { title: `${title ?? page} · ${decodeURIComponent(key)}` };
}

const updated = (iso: string | null) => {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
};

/** One docs page of a collection, from the registry (GET /v1/collections/{key}/docs/{page}), rendered as markdown. */
export default async function CollectionDocsPage({ params }: Props) {
  const raw = await params;
  const key = decodeURIComponent(raw.key);
  const page = decodeURIComponent(raw.page);
  if (!DOCS_PAGE.test(page)) notFound();
  const docs = await loadDocsIndex(key);
  if (docs.status !== "ok") return <DocsNotice state={docs} />;
  const doc = await loadDocsPage(key, page);
  if (!doc.ok) return <Problem>{doc.error}</Problem>;
  if (!doc.value) notFound();
  const { title, body } = splitTitle(doc.value.markdown);
  const when = updated(doc.value.updated_at);

  return (
    <div className="grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-10">
      <DocsNav collection={key} pages={docs.pages} current={page} />
      <article className="min-w-0 max-w-3xl">
        <header className="mb-6 border-b border-border/60 pb-5">
          <h2 className="text-2xl font-semibold tracking-tight">{title ?? doc.value.title}</h2>
          {when && <p className="mt-1.5 text-xs text-muted-foreground">Updated {when}</p>}
        </header>
        <Markdown values={{ api: publicApiBase(), site: await requestOrigin(), collection: key }}>{body}</Markdown>
      </article>
    </div>
  );
}
