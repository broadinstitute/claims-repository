import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DocsNotice } from "@/components/public/collection-docs";
import { seg } from "@/lib/public/api";
import { loadDocsIndex } from "@/lib/public/collection";

type Props = { params: Promise<{ key: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: `Docs · ${decodeURIComponent((await params).key)}` };
}

/** Docs tab: opens the collection's first page; says why when there is none. */
export default async function CollectionDocsIndex({ params }: Props) {
  const key = decodeURIComponent((await params).key);
  const docs = await loadDocsIndex(key);
  if (docs.status === "ok" && docs.pages.length > 0) redirect(`/collections/${seg(key)}/docs/${seg(docs.pages[0].page)}`);
  return <DocsNotice state={docs} />;
}
