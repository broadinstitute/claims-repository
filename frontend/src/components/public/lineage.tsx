import { Status } from "@/components/admin/shared";
import type { Doc, Lineage as LineageData, LineageEdge, LineageNode } from "@/lib/public/api";
import { labelOf, number, plural } from "@/lib/public/ids";
import { IdLink } from "./refs";

type Ctx = { byId: Map<string, LineageNode>; out: Map<string, LineageEdge[]>; expandAt: Map<string, LineageEdge>; docs: Map<string, Doc> };

function NodeLink({ id, ctx }: { id: string; ctx: Ctx }) {
  return <IdLink id={id} label={labelOf(ctx.docs.get(id)) ?? ctx.byId.get(id)?.name ?? null} />;
}

const forward = (ctx: Ctx, id: string) => (ctx.out.get(id) ?? []).filter(e => ctx.byId.get(e.to)?.direction !== "incoming");

/** What an object was made from and with, as a tree: each reference slot (or deposited edge) leads to the object it
 * names, followed as deep as the API went. An object reached more than once is expanded where it is nearest the
 * root (breadth-first) and only linked elsewhere. */
function Tree({ id, ctx, level }: { id: string; ctx: Ctx; level: number }) {
  const edges = forward(ctx, id);
  if (!edges.length) return null;
  return (
    <ul className={level ? "mt-1.5 space-y-1.5 border-l border-border/60 pl-4" : "space-y-1.5"}>
      {edges.map((e, i) => {
        const node = ctx.byId.get(e.to);
        const expanded = ctx.expandAt.get(e.to) === e;
        return (
          <li key={`${e.label}-${e.to}-${i}`} className="text-sm">
            <span className="mr-2 whitespace-nowrap font-mono text-[11px] text-muted-foreground">{e.label}{e.kind !== "reference" ? ` (${e.kind})` : ""} →</span>
            <NodeLink id={e.to} ctx={ctx} />
            {node && !node.stored && <span className="ml-2"><Status tone="warn">not stored</Status></span>}
            {expanded ? <Tree id={e.to} ctx={ctx} level={level + 1} />
              : forward(ctx, e.to).length > 0 && <span className="ml-2 text-[11px] text-muted-foreground">(its references are listed where it first appears)</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function LineageView({ data, docs }: { data: LineageData; docs: Map<string, Doc> }) {
  const byId = new Map(data.nodes.map(n => [n.id, n]));
  const out = new Map<string, LineageEdge[]>();
  for (const e of data.edges) out.set(e.from, [...(out.get(e.from) ?? []), e]);
  const ctx: Ctx = { byId, out, expandAt: new Map(), docs };
  // Breadth-first from the object: the first edge to reach a node is where that node is expanded.
  const seen = new Set([data.id]);
  for (let queue = [data.id]; queue.length;) {
    const next: string[] = [];
    for (const id of queue) for (const e of forward(ctx, id)) {
      if (seen.has(e.to)) continue;
      seen.add(e.to); ctx.expandAt.set(e.to, e); next.push(e.to);
    }
    queue = next;
  }
  const incoming = data.edges.filter(e => e.to === data.id && byId.get(e.from)?.direction === "incoming");
  return (
    <div className="space-y-5">
      <section>
        <h3 className="mb-2 text-sm font-semibold">Made from and with</h3>
        {forward(ctx, data.id).length ? <Tree id={data.id} ctx={ctx} level={0} />
          : <p className="text-sm text-muted-foreground">This object references no other object.</p>}
      </section>
      <section>
        <h3 className="mb-2 text-sm font-semibold">Referenced by{incoming.length ? ` (${number(incoming.length)})` : ""}</h3>
        {incoming.length ? (
          <ul className="space-y-1.5">
            {incoming.map((e, i) => <li key={`${e.from}-${i}`} className="text-sm">
              <NodeLink id={e.from} ctx={ctx} />
              <span className="ml-2 whitespace-nowrap font-mono text-[11px] text-muted-foreground">via {e.label}</span>
            </li>)}
          </ul>
        ) : <p className="text-sm text-muted-foreground">No stored object references this one.</p>}
      </section>
      {data.truncated && <p className="text-xs text-muted-foreground">The lineage was cut at {plural(data.nodes.length, "object")}; follow the links for more.</p>}
    </div>
  );
}
