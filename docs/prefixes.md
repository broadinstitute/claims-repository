# Prefixes, identifier links and collection membership

OpenDORE (Open Digital Object Registry & Exchange) stores DAPPER objects at content addresses. This page says
how OpenDORE turns the identifiers inside those objects into web addresses, and why every object now belongs to a
collection. Decided 2026-12-06. Code: `service/prefixes.py`. Tables: `schema/migrations/013_collection_prefixes.sql`.

## Why prefixes matter here

A CURIE such as `MGI:1201673` is a prefix (`MGI`) and a local id (`1201673`). The prefix's expansion turns it
into an address: `http://www.informatics.jax.org/accession/MGI:` + `1201673`.

A DAPPER id is computed from the CURIEs in the object exactly as written. Measured on a DAPPER 0.3.0 encoding,
the same Proposition gets three different ids when it names `MGI:1201673`, `mgi:1201673` or the expanded URL.
Two rules follow:

- **OpenDORE never rewrites a CURIE.** Not to another spelling, not to its expansion.
- **Prefixes never enter a stored object.** A prefix map stored in an object would change its id.

So expansions live beside the objects, and links are computed when an object is served.

## Prefixes belong to collections

There is no repository-wide prefix table. Each collection declares its own prefixes. Two collections may use the
same prefix with different expansions; OpenDORE reports that, and does not refuse it.

Only DAPPER's own prefixes hold everywhere. They are read from the vendored DAPPER schema:

| Prefix | Expansion |
|---|---|
| `dapper` | `https://broadinstitute.github.io/dapper/ns#` |
| `dapper_class` | `https://broadinstitute.github.io/dapper/model/reference/classes/` |
| `dapper_slot` | `https://broadinstitute.github.io/dapper/model/reference/slots/` |
| `dapper_enum` | `https://broadinstitute.github.io/dapper/model/reference/enums/` |
| `dapper_type` | `https://broadinstitute.github.io/dapper/model/reference/types/` |

`KPN.TRAIT` was in the old repository-wide list. It is now a prefix like any other: a collection that uses it
declares it (the PIGEAN collection's manifest does).

## Declaring prefixes

A collection's prefixes come from three places. All three follow the same rules.

- **A deposit.** A DAPPER document may carry a top-level `prefixes` map, as DAPPER's tools write it:

  ```json
  {"collection": "reveal-results", "dapper_version": "0.3.1",
   "document": {"prefixes": {"MGI": "http://www.informatics.jax.org/accession/MGI:"},
                "propositions": [...], "claims": [...]}}
  ```

  A flat deposit (`objects`) puts `prefixes` beside `objects`. The map is checked, recorded on the collection,
  and removed before the objects are validated. The receipt's `collection.prefixes_declared` lists the prefixes
  this deposit added (absent when it added none). `odore objects deposit` sends a document's `prefixes` with
  every part.
- **An object collection's manifest** (`prefixes`, in `api/collections/object-collection.schema.json`), recorded
  when the collection is registered.
- **A file-based collection's manifest** (`prefixes`, as before), recorded when a release is published.

A collection keeps a prefix once declared. Later deposits use it without declaring it again. Declaring it again
with the same expansion changes nothing.

## The rules

All rules apply within one collection.

1. **A prefix keeps its first expansion.** Declaring it again with another expansion is refused (400). The message
   names the prefix and both expansions. Reason: objects already deposited were checked against the first
   expansion, and their links would silently change.
2. **One expansion has one spelling.** `GEO:` and `geo:` both mapping to the same URI is refused, in one deposit or
   across deposits. Reason: the two spellings give two ids for one thing, and nothing could tell them apart later.
   The database enforces this too (a unique key on collection and expansion), so two deposits racing cannot both
   win.
3. **DAPPER's prefixes are reserved.** A collection may not give `dapper`, `dapper_class`, `dapper_slot`,
   `dapper_enum` or `dapper_type` another expansion. Declaring one with DAPPER's own expansion is allowed and not
   stored. Mapping another prefix to a DAPPER expansion is refused by rule 2.
4. **Every CURIE needs a declared prefix.** Each CURIE in a deposited object's identifier slots must use a prefix
   the collection declares (in this deposit or before) or a reserved one. Otherwise the whole deposit is refused
   (400), naming the object, the slot and the value. This holds for objects already stored too: depositing an
   existing object into a second collection checks it against that collection's prefixes.
5. **An open collection may add prefixes over time.** Any deposit into an open release may declare new ones.
6. **Corrections go through an operator, and are kept.** Every declaration is written to
   `collection_prefix_history` with who made it (key id or login email), when, and the deposit that carried it.
   `service.prefixes.correct()` changes an expansion and records the previous one with a note. There is no
   correction endpoint yet. A correction changes links, never ids.

Correcting a file-based collection's prefix by editing its manifest is a different thing: manifest `prefixes`
are part of the collection's minting section, so a changed manifest re-addresses the claims it mints. Use an
operator correction instead.

## Which values are identifiers

The vendored DAPPER schema says which slots hold identifiers:

- slots whose range is a `uriorcurie`, `uri` or `curie` type (`about_entities`, `subject_entity`, `relation`,
  `doi`, `was_attributed_to`, ...);
- slots that reference another class (`proposition`, `has_evidence`, ...);
- inside inlined objects (`contexts`, `dimension_values`, ...), the same slots of the inlined class.

Prose slots are never read. A plain string slot such as `alternate_identifier` is not checked or linked, even when
its value looks like a CURIE.

Not CURIEs, so never checked and never linked: absolute IRIs (`http://...`, `s3://...`), URNs
(`urn:dapper:agent:...`, which have no web address) and `mailto:`. A value with no colon or with spaces is not a
CURIE either.

Edges (`used_edges`, ...) are not checked. They are stored with their deposit and are not served as objects.

## Every object belongs to a collection

`POST /v1/deposits` must name a `collection`, and for an object collection with several open releases, the
`release`. A deposit naming none is refused (400). An object collection keeps accepting objects while it has an
open release.

An object belongs to a collection when:

- it is a member of one of the collection's object releases (`release_objects`);
- it is a claim, or the proposition of a claim, that a file-based release minted (`result_claims`);
- it is a Dataset of a release, or the release's own ResultCollection.

An object may belong to many collections. OpenDORE does not restrict this. It tracks it (below).

## Serving

`GET /v1/objects/{id}` returns the stored document as before, plus presentation-only members. They are computed
on each request, never stored and never hashed.

```json
{
  "id": "dapper:KnowledgeGap.…",
  "class_name": "KnowledgeGap",
  "about_entities": ["MGI:42", "dapper:Mechanism.…"],
  "...": "the stored slots, sorted",
  "collections": [
    {"key": "pfx-a", "title": "Mouse catalog", "version": "1"},
    {"key": "pfx-b", "title": "Other catalog", "version": "1"}
  ],
  "links": {"dapper:Mechanism.…": "https://…/v1/objects/dapper:Mechanism.…"},
  "links_by_collection": {
    "pfx-a": {"MGI:42": "http://www.informatics.jax.org/accession/MGI:42"},
    "pfx-b": {"MGI:42": "https://identifiers.org/mgi/MGI:42"}
  }
}
```

- `collections`: one entry per collection release holding the object, open releases included; `title` when the
  collection has one. Membership covers what is listed under "Every object belongs to a collection" above, and
  nothing else. So `[]` is also served for objects a file-based publish stores beside its claims (scores,
  evidence, files, activities, gene sets), for objects the PIGEAN loader wrote, and for objects deposited before
  this change. Those get links only for reserved prefixes.
- `links`: `{CURIE: URL}` for every identifier whose prefix is reserved, or declared alike by the collections
  holding the object. A `dapper:` id links to this service's resolver (`{PUBLIC_BASE}/v1/objects/{id}`), because
  DAPPER's own expansion ends in `#`: a browser never sends the part after it, so no server can resolve it.
  `dapper_class:` and the other reserved prefixes use DAPPER's expansions. A prefix no holding collection declares
  gets no link.
- `links_by_collection`: present only when the holding collections declare a prefix the object uses with different
  expansions. Those CURIEs are left out of `links`.
- Three classes have a stored slot named `links` (CausalGraph, MechanisticModel, StructuralCausalModel). For
  them, and for any stored document that holds a `links` key, the map is served as `identifier_links`, so it
  never replaces stored content.

Unchanged: the HTML landing page, `POST /v1/objects:batchGet` and query rows serve the stored document without
these members. A client that sends a served document back as a deposit must drop them first; validation refuses
unknown slots.

`GET /v1/collections/{key}` returns the collection's `prefixes` (`{PREFIX: expansion}`). An object collection
with only open releases is now described from its registered definition (`release` is null), so an open
collection's prefixes and title can be read before its first close.

`GET /v1/vocabulary` (and GraphQL `identifierResolution`) lists only the reserved prefixes, with a note that every
other prefix belongs to a collection.

## Objects in several collections

The admin API (`/v1/admin/api`, the admin console's) reports membership:

- `GET /overview` has `objectsInSeveralCollections` (objects held by more than one collection; versions of one
  collection count once) and `objectsUncollected` (objects deposited with no collection that no object release
  holds yet).
- `GET /objects/in-several-collections?page=&page_size=` lists those objects, each with its collections.
- `GET /prefix-disagreements?limit=` lists prefixes that collections declare differently, and the objects held by
  two such collections that use one, with the CURIEs and each collection's expansion. It reads at most `limit`
  objects (default 5,000) and says when it stopped (`truncated`).
- `GET /objects/{id}` has `collections` and `prefixDisagreements`.

A disagreement is reported, never refused.

## Storage

Migration `013_collection_prefixes.sql` adds:

- `collection_prefixes`: one row per collection and prefix (primary key), unique per collection and expansion,
  with who declared it, when, from which deposit, and the source (`deposit`, `manifest`, `admin`, `correction`).
- `collection_prefix_history`: every declaration and correction, oldest first.
- an index on `release_objects (object_id, collection_key)`, so membership is read by object.

`scripts/migrate.py` backfills `collection_prefixes` from every published release's manifest `prefixes` when the
table is empty. A prefix that conflicts is reported and skipped. SQLite databases get the tables on connect.

## Placing uncollected objects

`scripts/collect_objects.py` makes objects that were deposited with no collection members of an open release of
a named object collection. It is a dry run unless given `--apply`.

```bash
.venv/bin/python scripts/collect_objects.py --db scratch.db --collection reveal-results            # report only
.venv/bin/python scripts/collect_objects.py --db scratch.db --collection reveal-results --release 2026.12.0 \
    --class ScientificAccount --prefix MGI=http://www.informatics.jax.org/accession/MGI: --apply
```

- It applies the deposit rules: an object with a CURIE whose prefix the collection does not declare is left out
  and listed. `--prefix PREFIX=EXPANSION` declares prefixes first, as a deposit would.
- Each object keeps the deposit that first stored it. No stored document changes.
- `--class` and `--deposit` narrow what it places; `--limit` caps it. Running it again places nothing new.
- It needs `--db` for SQLite. On MySQL (`CLAIMS_MYSQL_HOST` set), `--apply` also needs `--confirm-mysql`, because
  that is a deployment's live database.

## Before this is deployed

This change is on the `chase/opendor` branch. Do not deploy it until:

1. **REVEAL names a collection.** REVEAL deposits its job results with no collection on QA today. Every one of
   those deposits would be refused. A collection for them must be registered, its key granted to REVEAL's key, and
   a release opened, before REVEAL switches.
2. **Existing object collections declare their prefixes.** dismech, cfde-genesets and the others hold no prefixes
   yet. Their next deposit is refused if its objects name a CURIE (for example `HGNC.SYMBOL:` gene members). Add
   `prefixes` to their manifests and register them again, or send them with the next deposit.
3. **The migration runs.** `scripts/migrate.py` applies 013 and backfills file-based collections' prefixes.
4. **Uncollected objects are placed,** with `scripts/collect_objects.py`, dry run first.
5. **The frontend reads the new members** (`collections`, `links`, `links_by_collection`, `prefixes`).

When this was written QA and prod shared one database and deployed apart (each has had its own since 2026-12-11).
Until both run this version, the older one keeps accepting
deposits with no collection; those objects stay uncollected until the script places them. Readers must accept
`collections: []`.

## Known gaps

- An object collection with only open releases is described by `GET /v1/collections/{key}`, but is still left
  out of the `GET /v1/collections` list until its first close.
- A provenance document that a file-based release reads keeps dropping its own `prefixes` map; those prefixes are
  not declared on the collection.
- Claims served from the legacy PIGEAN tables belong to no collection, so their `KPN.TRAIT:` ids get no link.
- The overview count and `/prefix-disagreements` read the whole membership union. They have not been timed on
  the shared MySQL database.

## Later, not now

- `https://w3id.org/dapper/` as the `dapper:` expansion, redirecting record ids to this resolver. Ids would not
  change; RDF exports would.
- A JSON-LD context and a `Link` header on served objects.
- A correction endpoint in the admin API (the history it needs is stored now).
