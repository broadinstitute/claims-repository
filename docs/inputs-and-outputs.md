# Claims repository: inputs and outputs

Status: design justification (2026-11-09, per Chase) · Companions:
[query-graph-design.md](query-graph-design.md) (execution semantics, storage),
[method-modules.md](method-modules.md) (per-method GraphQL modules),
[claim-encoding.drawio](claim-encoding.drawio) (how claims are structured).

This document answers one question: **what goes into this service, what comes
out, and why each path is shaped the way it is.** It also corrects the one
easy misreading of the architecture up front:

> **GraphQL never accepts writes.** The GraphQL schema has no `Mutation`
> type (see `api/graphql/core.graphql`): clients cannot put content into the
> store through it — the only external write path is REST `POST /v1/deposits`.
> GraphQL does have one *internal* side effect, by design (2026-11-09, §3.5):
> serving a result MINTS its claim — the service synthesizes the claim from
> the result's index row plus the method's claim template, verifies it, and
> deposits it to justify the response. Clients supply nothing; the data
> already implied the claim; content addressing makes the minted document
> identical whenever it is minted.

## 1. The flow, end to end

```
PIGEAN result files (S3)                      other methods (EAGGL, ...)
        │                                              │
        ▼                                              ▼
bulk load (scripts/load_pigean.py)          external depositors (toolkit
  DATA PLANE ONLY: index rows (each          tier claims, other methods)
  naming its claim's precomputed address),         │
  Propositions, ClaimScores, Evidence +            ▼  INPUT (the only external
  ValueLocators, GeneSet entities, Files,      POST /v1/deposits  write path)
  Activities — NO claims                           │
        │                                          │
        ▼                                          ▼
STORAGE: dapper_objects (authoritative, verbatim, times_seen-counted)
         pigean_* index rows (each with claim_id + synthesis_inputs), rosters,
         claim_memberships, gene_set_entities, object_refs, claims registry
         (derived index tables — internal, rebuildable, NOT an API)
        │
        ├──▶ OUTPUT 1: GraphQL /v1/graphql — the SCIENTIFIC QUERY surface
        │     typed metrics, filters, ordering, joins, persisted queries;
        │     serving a result MINTS its claim (§3.5)
        │
        └──▶ OUTPUT 2: REST — OBJECTS ONLY
              GET /v1/objects/{id} (resolver), GET /v1/objects (list),
              GET /v1/objects/search; plus vocabulary and docs
```

## 2. Input: deposit is REST-only, on purpose

`POST /v1/deposits` takes DAPPER objects of any class and stores them
idempotently by content address (re-deposit of identical content →
`exists`, `times_seen` +1). External deposits are asserted by their
depositor, so deposited claims land immediately.

The body is either a DAPPER **document** — the shape dapper's tooling mints,
lists of nodes and edges under dapper's group names, so a whole
ScientificAccount with its claims, propositions, evidence, files, activities
and `used_edges` deposits in one request — or a flat list of **objects**.
Every node is validated (`service/dapper_validation.py`):

- its class is one dapper lets a document hold (a mixin such as Agent is not);
- it has only that class's slots, every required slot, lists and single
  values where the schema says, a string, number or boolean as each slot's
  type says (dates and URIs are checked only to be strings) or a value of its
  enum, and references to a class the slot's range allows, written
  `dapper:{Class}.{digest}`;
- its id is the DAPPER-ID-1 address of its content, computed with dapper's
  own identity module (`vendor/dapper`).

Not checked: the schema's conditional rules and dapper's provenance lint
profiles, which are not vendored, and the inside of an inlined object (it is
hashed and stored as given). A deposit is at most 1,000 objects, 5,000 edges
and 16 MB. A reference that resolves neither in the
bundle nor in the store is reported in `unresolved_references`, not refused.
Edges have no ids, so they are stored with the deposit that carried them
(`GET /v1/deposits/{id}`).

Identity ignores some slots (a File's location, an Activity's timestamp), so
two honest minters can hold different documents at one address. The first one
stored stands; a later deposit reports `exists` with `stored_differs: true`,
and the deposit record keeps that this depositor held a different copy.
Nothing stored is ever rewritten, and there is no delete. A stored document
that does not itself hash to the address is never taken for the object: the
deposit is refused, and an operator has to resolve it.

`POST /v1/claims`, the earlier route, was removed on 2026-11-12. It checked
structure and identifier shape only. With it went deposits at local-dev and
hand-written ids: the loader still writes local-dev objects straight to
storage, and they are served as before, but nothing enters through the API
that is not valid DAPPER at its DAPPER-ID-1 address.

Why the write path is REST and not GraphQL:

- **One auditable door.** Writes are the security- and integrity-sensitive
  path (`X-API-Key` guards deposit only; reads stay open). One
  endpoint with one request shape is easy to log, gate, and reason about.
- **Deposit is a transfer, not a query.** A bundle is a document upload with
  all-or-nothing semantics. GraphQL mutations would add nothing but a second
  serialization of the same bundle — and would blur the guarantee that the
  query surface cannot change state.
- **`index_hints` keep indexing explicit.** The depositor declares each
  claim's graph edge (subject/predicate/object/method/collection); the
  service never parses proposition text to guess at structure. That contract
  belongs next to the payload, in the deposit request.

## 3. Output 1: GraphQL is the scientific query surface

Everything that asks a *result-table-shaped question* — filter by a metric,
order by a metric, take top-N, join edges — goes through
`POST /v1/graphql`:

- every query is a collection's query template, run with `runQuery`; the
  catalog (`queries`, `GET /v1/queries`) says what each takes and returns.
  Callers edit **variables, never query text** — the constrained-query
  guarantee (the CFDE validation challenge is pigean's `top-genes-with-sets`).
  For a question no template asks, a caller writes ordinary GraphQL
  (`rows`, `Row.joined`, `Row.claim`), which the service checks against the
  manifest and bounds exactly like a template, so the guarantee holds;
- each plan step filters and orders on its own row kind's metrics only, so
  unlike scores **cannot** be blended, by construction. (Superseded on
  2026-11-18: there are no per-method typed fields.)

### Why there is no REST API over PIGEAN results / the index tables

The `pigean_*` tables are an **internal index** — a derived, rebuildable
projection of the authoritative DAPPER documents, shaped for fast
filter/sort/join. Exposing them over REST would mean:

1. **A second query language.** Metric filters, ordering, limits, and joins
   over REST query params is exactly the bespoke pattern language we decided
   not to build and maintain (the 2025-11-06 decision that made the wire
   format GraphQL). Every capability would exist twice and drift.
2. **Losing the constrained-query guarantee.** The GraphQL schema enumerates
   what can be asked: closed predicate set, module-private order enums,
   documented execution semantics (anchor-limit-before-join, deterministic
   ties, empty-vs-missing). Ad-hoc REST table access has none of that.
3. **Coupling consumers to storage.** The index tables' columns are an
   implementation detail of this service (SQLite locally, Aurora in QA). The
   moment a UI reads them directly — or through a thin REST mirror — schema
   evolution breaks consumers instead of resolvers.

So: **if the question mentions a metric, it is a GraphQL question.** This is
the invariant to keep as EAGGL and later methods arrive.

### 3.5 Claims are minted when queried (2026-11-09, Chase)

Bulk loads build the **data plane** only — the index tables plus the dapper
objects that are *observations, not assessments* (Propositions, ClaimScores,
EvidenceItems + ValueLocators, GeneSet entities, Files, Activities). **No
claims are stored at load.** Each index row instead carries the content
address of the claim it implies (computed with the method's claim template),
its `proposition_id`, and its `synthesis_inputs`: the reference IDs the claim
needs that the row's own values cannot recompute — the evidence items (whose
byte offsets exist only at load time), the provenance activity / agent / file,
and the gene-set entity. A row and the claim it names therefore always move
together; no later load, deposit, or lookup table can change what an existing
row synthesizes. Roster claims have their own index table keyed by the
claim's content address, so a roster row can never be overwritten.

When the scientific query surface serves a result, the service
**synthesizes** that row's claim — a pure function of the row + the shared
template (`service/pigean_template.py`, imported by both loader and service)
— **verifies** that its content address equals the row's precomputed one,
and on first serve deposits it: *minting the claim that justifies the query
response*. Every later serve from a live index row re-synthesizes,
re-verifies against the stored document, and counts a re-assertion: for claims, `times_seen` is an
**assertion counter**, a real usage signal. Serving a result row asserts its
claim whether or not the client selected the claim envelope: the row IS the
claim's content.

Rules that keep this sound:

- **The digest check is the guardrail, on every serve from a live index
  row.** Such a claim is served only if its synthesis matches the row's precomputed address and — once
  stored — the stored document exactly. Template drift, a stale vendored copy,
  a tampered index row, or a forged document at the row's address is refused
  loudly (a GraphQL error), never served. Deposit verifies DAPPER-ID-1 content
  addresses (the id must be the address of the content), never rewrites a
  stored document, reserves implied addresses, and may never
  overwrite a loaded, template-backed index row; the loader refuses to load
  over a stored document that differs from what it addresses identically.
  `scripts/audit_objects.py` re-verifies every claim the data implies across
  the whole store.
- **Assertions are written after the response, in one sorted batch.** While
  a GraphQL response is resolved, serving only *records* mints and
  re-assertions; once the whole response has succeeded they are written in
  one short batch in claim-id order (retried on lock conflicts). Every
  request takes its row locks in the same order — concurrent requests
  serving overlapping claims cannot deadlock — and a failed response writes
  nothing. Arguments are bounded (rows ≤ 500, topGenes ≤ 200, setsPerGene ≤
  50) and a request may assert at most 2,000 claims (aliases included).
- **A load replaces the (phenotype, collection) slices it covers**, and
  deletes only the loader's own rows (template-backed rows and roster
  edges). The slice delete never removes a REST-indexed row, but a loaded
  row written at the same key (phenotype, collection, and gene, gene set, or
  gene + set) supersedes it. The deposited claim stays stored and resolvable
  by id; it is just no longer indexed under that key. No stale loader-written
  association rows or membership edges survive a reload.
- **Superseded rosters stop being implied.** Superseded roster rows stay
  (keyed by their immutable claim address), but a roster is implied only
  while an edge cites it. One that was never served is never minted. One
  already minted stays a stored claim: `claim(id)` and `proposition(id)`
  serve it from its stored document (not re-synthesized) and count each
  serve. The same holds for claims whose association rows a reload replaced.
  Membership edges are scoped to the phenotype whose PIGEAN run observed them
  ('' for collection-wide deposits).
- **The GeneSet an association names depends on the load's inputs and,
  only for a (phenotype, collection) the load brings no membership for, on
  that slice's live roster.**
  - When a load brings that phenotype's membership file, the file is
    authoritative: a set it lists gets the member-ful entity, and a set it
    omits gets the member-less one. An identical reload names the identical
    subject.
  - When a load brings no membership for that (phenotype, collection), a
    set keeps the member-ful entity its live roster names (those edges
    stay). Otherwise it gets the member-less entity.
  - Another phenotype's membership never decides the subject: its
    member-less entity carries no membership provenance (exactly what a
    membership-less load mints). A membership file whose phenotype the
    gene-set file lacks is refused (`--membership-stats` / `--no-membership`).
- **Phenotypes are KPN traits.** Result files key phenotypes by legacy
  portal / PIGEAN keys (`IBD`); the loader resolves them through the KPN
  trait registry (pinned release of broadinstitute/kpn-data-models, loaded by
  `scripts/load_kpn_traits.py`), so propositions name the canonical trait
  (`KPN.TRAIT:0000505`) and statements its name. Every query accepts any of a
  trait's keys, and GraphQL `Phenotype` exposes the trait's ontology mappings
  (EFO:0003767, MONDO:0005265, MESH, DOID, OMIM, ...).
- **Numbers are normalized before hashing.** Result files carry some
  integer-typed values (1,149 `"beta": 0` in IBD); the index returns floats.
  The template hashes floats on both sides; ValueLocators keep the file's
  exact bytes ("0").
- The query event never enters the claim document (that would change its
  content address per query); assertion history lives beside it
  (`times_seen`, `first/last_seen_at`).
- GET never mints. Dereferencing an implied claim that nothing has served
  or deposited returns 404 "not yet asserted". A claim exists in the
  repository only because a GraphQL response served it or a depositor
  asserted it via `POST /v1/deposits`. At an implied address, a deposit is
  accepted only if it equals the template's document.
- **Membership claims are one roster claim per gene set** (not one per
  (gene, set) pair): proposition `(dapper:GeneSet, has_members,
  dapper:GeneSetCollection)`, the exact roster pinned by the entity's
  content-addressed `members` list — the GMT model, where the set entry IS
  the result row. The per-pair `claim_memberships` index still drives joins;
  all of a set's pairs point at its one roster claim (143,508 pairs → 3,851
  claims).

## 4. Output 2: REST is objects only (2026-11-09, Chase)

REST answers *identity-shaped questions* — "give me this thing", "what
points at this thing", "which things say X" — over **every** dapper object,
with no endpoint tied to claims or propositions:

| Endpoint | Question it answers |
|---|---|
| `GET /v1/objects/{id}` | Dereference ANY dapper ID (the resolver): consistent presentation for every class; JSON (with `collections` and `links`, computed per request: [prefixes.md](prefixes.md)), or a browser landing page whose references are resolver links |
| `GET /v1/objects` | Browse stored objects, optionally one `class_name` |
| `GET /v1/objects/search` | `references=<id>` (objects pointing at it: the claims assessing a proposition, everything about a GeneSet, ...), `q` (statement/name/description text), `match=slot:value` (exact string slot) — **no metric filters** |
| `POST /v1/objects:batchGet` | Many objects by id in one call (up to 500): `{"objects": {id: document}, "missing": [id]}`. A plain read; an implied claim nothing has asserted is missing, not minted |
| `GET /v1/objects/{id}/lineage?depth=N` | One object's lineage as nodes and edges: what it references (its slots and its deposited edges such as `used_edges`), to depth 1–3, and what references it (depth 1). Edges name the slot or edge class; at most 500 nodes, with `truncated` |
| `GET /v1/vocabulary` | What can be asked: categories, predicates, methods, metric semantics, identifier resolution (DAPPER's reserved prefixes + resolver template; other prefixes are per collection, [prefixes.md](prefixes.md)) |
| `GET /v1/docs`, `/v1/openapi.yaml` | The browsable REST contract |

Why one general surface instead of per-class endpoints: the store is
uniformly *dapper objects addressed by content*, so the questions are too —
resolve an ID, list a class, follow references in either direction. A
reference index (`object_refs`) makes "what points at X" a single generic
filter, which subsumes per-class fan-in endpoints: the claims assessing
proposition P is `search?class_name=Claim&references=P`. New classes (tier
claims, EAGGL factors, mechanisms) need no new endpoints.

These stay REST because their outputs are *shareable* (a resolver URL in
Slack), *tool-friendly* (curl, scripts, notebooks without a GraphQL client),
and metric-free — no score filters or sorts, so they cannot undermine the
constrained-query guarantee (§3). The **dereferenced claim envelope**
(scores, evidence + locators, provenance) and the **proposition fan-in with
full envelopes** live in GraphQL (`claim(id)`, `proposition(id)`), next to
the queries that produce them; GraphQL also mirrors the resolver
(`dapperObject(id)`).

### Examples

```bash
curl -X POST "$API/v1/objects:batchGet" -H 'Content-Type: application/json' \
  -d '{"ids": ["dapper:KnowledgeGap.zNV20nhHamt-a4CeAktQQPoAivOJe6xk", "dapper:Mechanism.kEJMDzCkDYE94DpWaXrQg-eC4gFGQyuX"]}'
# {"objects": {"dapper:KnowledgeGap.zNV2...": {...}}, "missing": ["dapper:Mechanism.kEJM..."]}

curl "$API/v1/objects/dapper:KnowledgeGap.zNV20nhHamt-a4CeAktQQPoAivOJe6xk/lineage?depth=2"
# {"id": ..., "nodes": [{"id", "class_name", "name", "stored", "direction", "depth"}, ...],
#  "edges": [{"from", "to", "label": "about_entities" | "Used" | ..., "kind": "reference" | "edge"}, ...], "truncated": false}
```

## 4.5 Deposits into a collection, and catalog releases (2026-11-18)

Every deposit names a collection (since 2026-12-06; [prefixes.md](prefixes.md)).
A deposit that names none is refused (400). Before that, a deposit could name
none, and REVEAL's job results went in that way: REVEAL must name a collection
before this version is deployed. A deposit names an **object collection** (a
collection whose releases are built from deposits, not from result files;
docs/collections.md §13) and one of its open releases. Its objects are stored
exactly as before (same ids, same receipt: `stored_differs`,
`unresolved_references`), and become members of that release, which the
collection's named queries read once the release is closed. A document's
`prefixes` map is declared on the collection, and every CURIE in an object's
identifier slots must use a prefix the collection declares.

- **Grants.** A key may write into a collection only if it was granted that
  collection in the admin console (Deposit keys → Collections). Without the
  grant it gets 403 for the collection.
- **Parts.** A catalog over 1,000 objects or 16 MB goes in several deposits:

```bash
# 1. Open the release (a key granted dismech).
curl -X POST "$API/v1/collections/dismech/releases" -H "X-API-Key: $KEY" \
  -H 'Content-Type: application/json' -d '{"version": "2026.11.0"}'
# 2. Send the parts. Each is an ordinary deposit naming the collection and release; resending one is safe.
curl -X POST "$API/v1/deposits" -H "X-API-Key: $KEY" -H 'Content-Type: application/json' \
  -d '{"collection": "dismech", "release": "2026.11.0", "document": {"knowledge_gaps": [...], "mechanisms": [...]}}'
# 3. Close it: its ResultCollection is minted and its named queries read it.
curl -X POST "$API/v1/collections/dismech/releases/2026.11.0:close" -H "X-API-Key: $KEY"
# Then query it like any collection.
curl -X POST "$API/v1/collections/dismech/queries/gaps-by-disease:run" \
  -H 'Content-Type: application/json' -d '{"variables": {"diseaseName": "coronary"}}'
```

- **Receipts.** A deposit into a collection reports `collection: {key,
  release, state, objects}`; `GET /v1/deposits/{id}` and `GET /v1/deposits`
  report `{key, release, release_id, state}` (null for a deposit made before
  every deposit named a collection). A receipt's `collection.prefixes_declared`
  lists the prefixes the deposit added to the collection, when it added any.
- A deposit that names a collection with no open release is refused (409).
  A job that wants its result in a collection must therefore deposit while a
  release of it is open.

## 5. The rule of thumb

- **Writing?** REST `POST /v1/deposits`, always.
- **Asking with a metric?** (filter, sort, top-N, join) GraphQL, always.
- **Asking with an ID, a reference, or text?** REST objects (`/v1/objects`,
  `/search`, `/{id}`) — general across every class, shareable URLs; GraphQL
  mirrors the lookups when you are already there.
- **Result tables?** Internal. No API, ever — they are how queries are fast,
  not what queries are made of.

## 6. Known deviations and futures

- The loader writes the data plane straight to storage, bypassing
  `POST /v1/deposits` — it deposits no claims (they are minted on serve), so
  the deposit door stays the only path for *claims* entering from outside.
  Once toolkit minting moves to DAPPER-ID-1 content addresses, the template
  should vendor from the toolkit (pinned), with the digest check as the
  contract between them.
- Deposit auth (`X-API-Key`) is enforced; see [Deposit keys](#deposit-keys).
- If a UI someday genuinely needs REST-shaped scientific results (e.g. CSV
  export of a challenge run), the shape that preserves the guarantee is a
  **persisted-query execution endpoint** (`GET /v1/queries/{name}?var=…`,
  running a vetted GraphQL document server-side) — not table access.

## 7. Known v0 limitations (accepted for QA)

Review rounds on 2026-11-09 left these open on purpose: each needs a design
decision or belongs to later hardening, and none can corrupt a stored
document. Every claim served from a live index row is re-synthesized and
checked against its content address. External deposits, and minted claims
whose rows a reload replaced or superseded, are served from the stored
document as stored (its address was verified when it was deposited or
minted).

- **`geneSet` without `phenotype` mixes observations.** A gene set observed
  under several phenotypes resolves to whichever observation the lookup
  finds first. Pass `phenotype` for a definite answer. A member_of edge
  added by a REST index hint renders the loaded GeneSet entity, not the
  `dapper_id` the hint named.
- **A raw key used before the registry knows it.** A REST deposit that
  indexes a phenotype by a key the KPN trait registry does not yet resolve
  stores rows under that raw key. Once the registry learns the key, queries
  find those rows under every key of the trait, but the rows themselves are
  not rewritten to the canonical id.
- **The trait-release guard proves publication, not provenance.** The
  loader refuses a release file that is modified, untracked, or unpublished.
  Published means a remote whose every fetch and push URL is non-local
  contains the commit in a remote-tracking branch, or advertises a branch
  or tag at it (`git ls-remote`, asked only when no tracking branch
  matches; bounded by a timeout and failing closed). A local-only commit or
  tag, a remote with any local URL, and a bare `FETCH_HEAD` checkout do not
  count: clone the release (a tag-pinned or shallow clone works) or add it
  as a remote. Remote-tracking branches are trusted as last fetched, so a
  branch fetched from elsewhere before `git remote set-url` still counts.
  That proves the commit was published somewhere, not which repository, so
  `source_url` names the upstream repository by convention. A load forced with `--allow-unpublished` is recorded with an
  `unpublished:` source URL (and no commit when the file is not the
  committed blob), and `/v1/vocabulary` reports `published: false`.
- **Registry replacement checks result keys, not every use.** The guard
  refuses a release under which a stored result key (in the index tables or
  membership edges) would resolve differently: its trait is dropped, or the
  key is unmapped or moved to another trait. It does not inspect phenotype
  ids embedded in stored documents.
- **Membership edges are trusted to cite rosters.** A deposited membership
  edge that cites a roster claim is accepted without checking that the
  roster lists the gene. `scripts/audit_objects.py` reports an edge citing a
  loader-written roster — a loaded roster claim, a deposited claim on a
  loaded roster's proposition, or a has_members claim about a loaded
  GeneSet — when that roster is for another gene set or collection, or does
  not list the gene. Other deposited rosters' members are not checked (no
  fixed identifier form), only counted.
- **Deposit is check-then-write.** Two concurrent deposits at one address
  can both pass the existence check.
  - If the documents differ, the re-read after the upsert catches the
    loser: it gets a 400, and its transaction, including the upsert's
    count, is rolled back.
  - If the documents are the same, both are counted, but both report
    status "created".
- **Text matching differs by backend.**
  - `q` uses LIKE, where trailing spaces are significant on both backends.
    SQLite `lower()` folds ASCII only, while MySQL `LOWER()` folds Unicode.
  - `match=slot:value` compares with `=`. MySQL ignores trailing spaces
    there (PAD SPACE), so `match=subject_entity:NOD2%20` matches `NOD2`.
    SQLite does not.
- **Local-dev addresses are byte-exact over canonical JSON.** A client that
  re-serializes numbers (e.g. JavaScript turning `1.0` into `1`) changes the
  digest, so a re-deposit of the same claim is refused. DAPPER-ID-1 number
  canonicalization (Task 5) resolves this.
- **Envelope reads are not batched.** Each served row costs about six
  SELECTs. A request is bounded at 25,000 queries and 2,000 assertions;
  batching is a performance follow-up, not a correctness gap.

## Deposit keys

`POST /v1/deposits` needs a depositor's key in the `X-API-Key` header.
Reads, GraphQL and collection queries need none.

- **One key per depositor.** A key names an agent, a pipeline or a client. Its name is what readers see.
- **Issue, list, revoke** in the admin console's **Keys** page ([admin-console.md](admin-console.md)), which
  records who did it, or with `scripts/api_key.py`:

  ```bash
  .venv/bin/python scripts/api_key.py issue "REVEAL agent service (QA)" --by you@example.org
  .venv/bin/python scripts/api_key.py list
  .venv/bin/python scripts/api_key.py revoke key_0123456789abcdef --by you@example.org
  ```

  `issue` prints the key once. The service stores only its SHA-256, so a lost key is replaced, not
  recovered. The script writes to whichever database the `CLAIMS_*` environment selects; for MySQL it also
  requires `--database <name>`, because QA and prod each have a database on the same cluster and a key works only in the one it was issued in.
- **A missing, unknown or revoked key gets 401**, with one message for all three, before the body is read.
  Until a key has been issued, every deposit is refused.
- **Every accepted bundle is a deposit record**: the key, the time, and each object with whether this
  deposit created it or it already existed, plus the document's edges. It is written in the same transaction as the objects, so a
  rejected bundle leaves no record. The response carries `deposit_id` and `depositor`.
- **Anyone can read who deposited what**: `GET /v1/deposits?object=<dapper id>`,
  `GET /v1/deposits?deposited_by=<key id>`, `GET /v1/deposits/{deposit_id}`, and the `deposited_by` and
  `deposit` filters on `GET /v1/objects/search`. A depositor is shown as its key id and name; the key and
  its hash are never served, and the admin table browser hides the hash column.
- **Not a deposit**: a claim the service mints when a query is served, and anything a loader or
  `publish_collection.py` writes. Those have no depositor.
- **Revoking** stops new deposits at once and keeps the key's past deposits attributed to it. Nothing can be
  un-deposited: the store is content-addressed and has no delete.

To deploy: apply `schema/migrations/007_deposit_keys.sql` with `scripts/migrate.py`, then deploy the code,
then issue keys. The enforcing code reads `api_keys` on every deposit, so the migration comes first.

