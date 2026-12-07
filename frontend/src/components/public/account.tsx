import { Callout, Hash, KeyValues, Mono, Panel, Status, type Tone } from "@/components/admin/shared";
import { getMany, type Doc } from "@/lib/public/api";
import { idList, isDapperId, number, questionOf, referencedIds, shortId, text } from "@/lib/public/ids";
import { IdLink, Prose, Value, type RefContext } from "./refs";

// A ScientificAccount laid out the way the admin Accounts page shows one: its question, context and closing
// remarks, the activity that built it, then each component claim with its proposition and evidence, each evidence
// item's publication and located quotes, and the files those quotes address. Built from public reads only.

const directionTone = (direction: string | null): Tone =>
  direction === "SUPPORTS" ? "good" : direction === "REFUTES" || direction === "CONTRADICTS" ? "bad" : "neutral";

/** Fetches what an account points at, a level at a time: the account's own references, then each claim's
 * proposition and evidence, then each evidence item's publication and locators, then the files they address. */
export async function loadAccount(account: Doc, ctx: RefContext) {
  const fetchNew = async (ids: string[]) => {
    const fresh = [...new Set(ids)].filter(id => isDapperId(id) && !ctx.asked.has(id));
    if (!fresh.length) return;
    fresh.forEach(id => ctx.asked.add(id));
    for (const [id, doc] of await getMany(fresh)) ctx.docs.set(id, doc);
  };
  const docs = (ids: string[]) => ids.map(id => ctx.docs.get(id)).filter((d): d is Doc => !!d);
  await fetchNew(referencedIds(account, String(account.id)));
  const claims = docs(idList(account.component_claims));
  await fetchNew(claims.flatMap(c => referencedIds(c, String(c.id))));
  const evidence = docs(claims.flatMap(c => idList(c.has_evidence)));
  await fetchNew(evidence.flatMap(e => [...idList(e.reference), ...idList(e.value_locators)]));
  const locators = docs(evidence.flatMap(e => idList(e.value_locators)));
  await fetchNew(locators.flatMap(l => idList(l.file)));
}

function Evidence({ id, index, ctx }: { id: string; index: number; ctx: RefContext }) {
  const doc = ctx.docs.get(id);
  if (!doc) return <Callout tone="warn" role="status">Evidence item {shortId(id)} is cited by the claim but not stored.</Callout>;
  const publicationId = idList(doc.reference)[0];
  const publication = publicationId ? ctx.docs.get(publicationId) : undefined;
  const locators = idList(doc.value_locators);
  return (
    <div className="space-y-3 rounded-md border border-border/50 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground">Evidence {index + 1}</span>
        {text(doc.direction) && <Status tone={directionTone(text(doc.direction))}>{text(doc.direction)}</Status>}
        <IdLink id={id} ctx={ctx} />
      </div>
      {text(doc.snippet) && <blockquote className="border-l-2 border-border pl-3 text-sm italic leading-6">{text(doc.snippet)}</blockquote>}
      <KeyValues rows={[
        ["Explanation", text(doc.explanation) ? <Prose key="e">{text(doc.explanation)}</Prose> : null],
        ["Context", text(doc.context) ? <Prose key="c">{text(doc.context)}</Prose> : null],
        ["Publication", publicationId ? <div key="p" className="space-y-1">
          <div>{text(publication?.title) ?? text(doc.reference_title) ?? "Title not stored"}</div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            {(["pmid", "doi", "citation"] as const).map(slot => publication?.[slot] !== undefined && (
              <span key={slot} className="inline-flex items-baseline gap-1"><span className="text-muted-foreground">{slot}</span><Value value={publication[slot]} ctx={ctx} /></span>
            ))}
            <IdLink id={publicationId} ctx={ctx} />
          </div>
        </div> : null],
        ["Located quotes", locators.length ? <div key="q" className="space-y-3">
          {locators.map(locatorId => {
            const locator = ctx.docs.get(locatorId);
            const fileId = idList(locator?.file)[0];
            const file = fileId ? ctx.docs.get(fileId) : undefined;
            return <div key={locatorId} className="space-y-1 text-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <IdLink id={locatorId} ctx={ctx} />
                {locator && <span className="font-mono text-muted-foreground">{text(locator.selector)} · bytes {String(locator.byte_start ?? "?")}+{String(locator.byte_length ?? "?")}</span>}
              </div>
              {fileId && <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-muted-foreground">in</span><IdLink id={fileId} ctx={ctx} />
                {file && <>{text(file.filename) && <Mono>{text(file.filename)}</Mono>}<Hash value={text(file.sha256)} /></>}
              </div>}
            </div>;
          })}
        </div> : <span key="q" className="text-muted-foreground">None: this evidence has no located quote.</span>],
      ]} />
    </div>
  );
}

function Triple({ proposition, ctx }: { proposition: Doc | undefined; ctx: RefContext }) {
  const [s, p, o] = [proposition?.subject_entity, proposition?.relation, proposition?.object_entity];
  if (!proposition || typeof p !== "string" || !p) return <span className="text-xs text-muted-foreground">A statement only (no subject, relation or object).</span>;
  return <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
    <Value value={s} ctx={ctx} /><span className="font-mono text-muted-foreground">—</span><Value value={p} ctx={ctx} /><span className="font-mono text-muted-foreground">→</span><Value value={o} ctx={ctx} />
  </span>;
}

function Claim({ id, index, conclusion, ctx }: { id: string; index: number; conclusion: boolean; ctx: RefContext }) {
  const doc = ctx.docs.get(id);
  const propositionId = idList(doc?.proposition)[0];
  const proposition = propositionId ? ctx.docs.get(propositionId) : undefined;
  const evidence = idList(doc?.has_evidence);
  return (
    <Panel padded title={`Claim ${index + 1}`} description={text(proposition?.statement) ?? (doc ? "The proposition has no statement." : undefined)}
      action={<span className="inline-flex gap-1.5">{conclusion && <Status tone="info">conclusion</Status>}{text(doc?.direction) && <Status tone={directionTone(text(doc?.direction))}>{text(doc?.direction)}</Status>}</span>}>
      {!doc ? <Callout tone="warn" role="status">This claim is listed by the account but not stored: <Mono>{id}</Mono></Callout> : <div className="space-y-4">
        <KeyValues rows={[
          ["Assessment", text(doc.statement) ? <Prose key="s">{text(doc.statement)}</Prose> : null],
          ["Status", text(doc.status) ? <Status key="st">{text(doc.status)}</Status> : null],
          ["Proposition", propositionId ? <div key="p" className="space-y-1"><IdLink id={propositionId} ctx={ctx} /><div><Triple proposition={proposition} ctx={ctx} /></div></div> : null],
          ["Claim", <IdLink key="c" id={id} ctx={ctx} />],
        ]} />
        <div className="space-y-3">
          <h3 className="text-sm font-semibold">Evidence ({number(evidence.length)})</h3>
          {evidence.length ? evidence.map((e, i) => <Evidence key={e} id={e} index={i} ctx={ctx} />)
            : <p className="text-sm text-muted-foreground">This claim cites no evidence.</p>}
        </div>
      </div>}
    </Panel>
  );
}

export function AccountView({ account, ctx }: { account: Doc; ctx: RefContext }) {
  const questionId = questionOf(account);
  const question = questionId ? ctx.docs.get(questionId) : undefined;
  const activityId = idList(account.was_generated_by)[0];
  const activity = activityId ? ctx.docs.get(activityId) : undefined;
  const claims = idList(account.component_claims);
  const conclusions = new Set(idList(account.conclusion_claims));
  return <>
    <Panel padded title="Account" description="The question this account answers, how it was built, and what it concludes.">
      <KeyValues rows={[
        ["Question", questionId ? <div key="q" className="space-y-1">
          {(text(question?.text) ?? text(question?.gap_description)) && <Prose>{text(question?.text) ?? text(question?.gap_description)}</Prose>}
          <IdLink id={questionId} ctx={ctx} />
        </div> : null],
        ["Context", text(account.context) ? <Prose key="c">{text(account.context)}</Prose> : null],
        ["Closing remarks", text(account.closing_remarks) ? <Prose key="r">{text(account.closing_remarks)}</Prose> : null],
        ["Attributed to", idList(account.was_attributed_to).length ? <div key="a" className="space-y-1">
          {idList(account.was_attributed_to).map(a => <div key={a}><IdLink id={a} ctx={ctx} /></div>)}
        </div> : null],
        ["Built by", activityId ? <div key="b" className="space-y-1">
          <IdLink id={activityId} ctx={ctx} />
          {text(activity?.software_name) && <div className="text-xs text-muted-foreground">{text(activity?.software_name)} {text(activity?.software_version)}</div>}
        </div> : null],
        ["Claims", `${number(claims.length)}${conclusions.size ? `, of which ${number(conclusions.size)} conclude` : ""}`],
      ]} />
    </Panel>
    {claims.map((c, i) => <Claim key={c} id={c} index={i} conclusion={conclusions.has(c)} ctx={ctx} />)}
    {claims.length === 0 && <Callout tone="warn" role="status">This account lists no component claims.</Callout>}
  </>;
}

/** Ids the account view fetched but the registry does not hold. */
export const missingOf = (ctx: RefContext) => [...ctx.asked].filter(id => !ctx.docs.has(id));
