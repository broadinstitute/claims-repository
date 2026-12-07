import type { Metadata } from "next";
import Link from "next/link";
import { Mono, Panel, Status } from "@/components/admin/shared";
import { isObjectCollection, shownRelease, Table } from "@/components/public/collection-sections";
import { attempt, Problem } from "@/components/public/problem";
import { A, emptyContext, IdLink } from "@/components/public/refs";
import { getMany, getMembers, seg } from "@/lib/public/api";
import { loadCollection } from "@/lib/public/collection";
import { isDapperId, number } from "@/lib/public/ids";

type Props = { params: Promise<{ key: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
const MEMBERS_SHOWN = 200;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: `Releases · ${decodeURIComponent((await params).key)}` };
}

/** Releases tab: every release, and (object collections) the members of the release shown, a class at a time. */
export default async function CollectionReleases({ params, searchParams }: Props) {
  const key = decodeURIComponent((await params).key);
  const query = await searchParams;
  const release = one(query.release).slice(0, 100) || undefined;
  const selectedClass = /^[A-Za-z]{1,64}$/.test(one(query.class)) ? one(query.class) : "";
  const base = `/collections/${seg(key)}`;

  const detail = await loadCollection(key, release);
  if (!detail.ok) return <Problem>{detail.error}</Problem>;
  if (!detail.value) return <Problem>This release of the collection was not found.</Problem>;
  const c = detail.value;
  const isObjects = isObjectCollection(c);
  const { releases, version, closed } = shownRelease(c);
  const members = isObjects && selectedClass && closed && version ? await attempt(() => getMembers(key, version, selectedClass)) : null;
  const memberCtx = emptyContext();
  if (members?.ok && members.value?.length) {
    const read = await attempt(() => getMany(members.value!.slice(0, MEMBERS_SHOWN).filter(isDapperId)));
    if (read.ok) for (const [mid, doc] of read.value) memberCtx.docs.set(mid, doc);
  }
  const withRelease = (extra: Record<string, string>) => `${base}/releases?${new URLSearchParams({ ...(release ? { release } : {}), ...extra })}`;

  return <>
    <Panel title={`Releases (${number(releases.length)})`} description="Every release of this collection, newest first as the registry lists them. Queries read the current release unless you name another.">
      {releases.length === 0 ? <p className="px-5 py-6 text-sm text-muted-foreground">No release yet.</p> : (
        <Table head={["Version", "State", "Date", "Release object"]} rows={releases.map(r => [
          r.state === "open" || r.version === version
            ? <span key="v" className={`font-mono text-xs ${r.version === version ? "font-semibold" : ""}`}>{r.version}{r.version === version && <span className="ml-2 font-sans text-[11px] font-normal text-muted-foreground">shown</span>}</span>
            : <Link key="v" href={`${base}/releases?release=${seg(r.version)}`} className={`font-mono text-xs ${A}`}>{r.version}</Link>,
          <Status key="s" tone={r.state === "open" ? "warn" : "neutral"}>{r.state}</Status>,
          <span key="d" className="whitespace-nowrap text-xs text-muted-foreground">{r.when ?? "—"}</span>,
          isDapperId(r.id) ? <IdLink key="i" id={r.id} /> : <span key="i" className="text-muted-foreground">—</span>,
        ])} />
      )}
    </Panel>

    {isObjects && c.objects && (
      <Panel title={`Members of ${version ?? "this release"} (${number(c.objects.total)})`}
        description={closed ? "Pick a class to list its members." : "This release is still open: its members are listed once it closes."}>
        <Table head={["Class", "Objects"]} rows={Object.entries(c.objects.classes).sort((a, b) => b[1] - a[1]).map(([name, n]) => [
          closed ? <Link key="c" href={`${withRelease({ class: name })}#members`} aria-current={name === selectedClass ? "true" : undefined}
            className={`${A} ${name === selectedClass ? "font-semibold" : ""}`}>{name}</Link> : name,
          <span key="n" className="tabular-nums">{number(n)}</span>,
        ])} />
        {members && <div id="members" className="scroll-mt-24 space-y-2 border-t border-border/50 px-5 py-4">
          <h3 className="text-sm font-semibold">{selectedClass} members</h3>
          {!members.ok ? <Problem>{members.error}</Problem>
            : !members.value ? <p className="text-sm text-muted-foreground">This release holds no {selectedClass} objects.</p>
            : <>
              <ul className="space-y-1">{members.value.slice(0, MEMBERS_SHOWN).map(id => <li key={id}>{isDapperId(id) ? <IdLink id={id} ctx={memberCtx} /> : <Mono>{id}</Mono>}</li>)}</ul>
              {members.value.length > MEMBERS_SHOWN && <p className="text-xs text-muted-foreground">Showing the first {number(MEMBERS_SHOWN)} of {number(members.value.length)}, in id order. <Link href={`/search?class=${seg(selectedClass)}`} className={A}>Browse {selectedClass} objects</Link></p>}
            </>}
        </div>}
      </Panel>
    )}
  </>;
}
