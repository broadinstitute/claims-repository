import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Status } from "@/components/admin/shared";
import { CollectionTabs } from "@/components/public/collection-tabs";
import { kindLabel, StarCount } from "@/components/public/collections";
import { StarButton } from "@/components/public/star-button";
import { accountGet, tryAccount } from "@/lib/account/api";
import { userAccess } from "@/lib/auth";
import { COLLECTION_KEY, loadCollection, loadDocsIndex } from "@/lib/public/collection";
import { seg } from "@/lib/public/api";
import { readStarred, starredIn, starsOf } from "@/lib/public/stars";

/** Whether the signed-in person starred this collection: null when signed out or when the API cannot say. */
async function starredByMe(key: string, user: { email: string; name: string | null } | null): Promise<boolean | null> {
  if (!user) return null;
  const list = await tryAccount(() => accountGet<unknown>(user, "stars"));
  return list.ok ? starredIn(readStarred(list.value), key) : null;
}

/** A collection's heading and tabs (Overview, Query, Docs, Releases); each tab is its own page below. */
export default async function CollectionLayout({ params, children }: { params: Promise<{ key: string }>; children: React.ReactNode }) {
  const key = decodeURIComponent((await params).key);
  if (!COLLECTION_KEY.test(key)) notFound();
  const access = await userAccess();
  const user = access.signedIn ? { email: access.email, name: access.name } : null;
  const [detail, docs, starred] = await Promise.all([loadCollection(key), loadDocsIndex(key), starredByMe(key, user)]);
  if (detail.ok && detail.value === null) notFound();
  const c = detail.ok ? detail.value : null;
  const org = c?.organization ?? null;
  // Stars show only when the API reports a count; signed in, the button also needs to know your own star.
  const stars = starsOf(c);
  const star = stars === null ? null
    : !user ? <StarButton collection={key} initial={{ starred: false, stars }} signedIn={false} next={`/collections/${seg(key)}`} />
    : starred === null ? <StarCount stars={stars} className="h-8 rounded-md border border-border px-2.5 text-[13px] text-muted-foreground" />
    : <StarButton collection={key} initial={{ starred, stars }} signedIn next={`/collections/${seg(key)}`} />;
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <Link href="/collections" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3.5" aria-hidden />Collections</Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight">{c?.title ?? key}</h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
              <span className="font-mono text-xs">{key}</span>
              {org && <span>by <Link href={`/collections?org=${seg(org.key)}`} className="font-medium text-foreground underline-offset-4 hover:underline">{org.name || org.key}</Link></span>}
              {c && <Status>{kindLabel(c.kind ?? (c.objects ? "objects" : "files"))}</Status>}
            </div>
          </div>
          {star}
        </div>
      </div>
      <CollectionTabs base={`/collections/${seg(key)}`} docsCount={docs.status === "ok" ? docs.pages.length : null} />
      <div className="space-y-6">{children}</div>
    </div>
  );
}
