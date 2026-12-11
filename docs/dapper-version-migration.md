# DAPPER versions and migrations

Each DAPPER release can change which slots exist and which are hashed, so it can change the id that an object's
content mints to. The repository keeps working across releases this way:

- **DAPPER ships the conversion.** Every release that changes a shape ships a converter step from the previous
  release (DAPPER's `converter/migrate.py`, `STEPS`). The steps chain, so a document written for any earlier
  release reaches the current one.
- **The repository applies it.** A *migration* brings everything stored to the vendored DAPPER: deposited
  documents, the claims collections have served, and the object releases that list them.
- **Nothing published breaks.** An old id keeps resolving to the bytes it was published with, and names the id
  that replaces it (`deprecated_by`). Old objects are never edited or deleted.

The code is `service/dapper_migration.py`. You run it from the admin console's **DAPPER versions** page
(`/admin/dapper`) or with `scripts/dapper_migrate.py`. Both drive the same runs, recorded in the database.

## Contents

1. [How an id depends on the schema](#how-an-id-depends-on-the-schema)
2. [The vendored versions](#the-vendored-versions)
3. [What a migration does](#what-a-migration-does)
4. [How an old id behaves afterwards](#how-an-old-id-behaves-afterwards)
5. [Running a migration](#running-a-migration)
6. [Reading a plan](#reading-a-plan)
7. [When DAPPER releases: the order of operations](#when-dapper-releases-the-order-of-operations)
8. [Guarantees and limits](#guarantees-and-limits)
9. [Tables](#tables)
10. [Decisions](#decisions)
11. [Measured](#measured)

## How an id depends on the schema

DAPPER-ID-1 hashes the class name and, for each slot the class marks `hashable`, the slot's name and value. Slot
URIs, ranges and descriptions don't enter the id. So an object mints the same id under two versions exactly when
its class still exists, every key is still a slot, and the same keys are hashable.

An id can therefore change in two ways, and a migration handles both:

- **Shape changes.** A slot is removed or renamed, or a class goes. The old document no longer validates, and
  DAPPER's converter step rewrites it.
- **Hashing changes.** The document still validates, but a slot was added to or dropped from the hash (0.3.1
  stopped hashing `name`, for example). The same content mints a new id, so the object is re-minted. Everything
  that references it is re-minted too.

## The vendored versions

- `vendor/dapper/` holds the current DAPPER: schema, identity module and converter. Deposits are checked against
  it and claims are minted with it.
- `vendor/dapper-archive/<version>/` keeps every version vendored before it. Each archived version is used to
  recognise what it minted, and to re-mint a render as that version would have.
- `service/collections/identity_versions.py` loads each version under its own module name.

`scripts/vendor_dapper.py --ref X` archives the outgoing version, vendors X, and then checks that DAPPER's
converter chains every archived version to X:

```
  migrates from 0.2.1-a1: 0.2.1-a1 -> 0.3.0-a1 -> 0.3.0 -> 0.3.1
  migrates from 0.3.0-a1: 0.3.0-a1 -> 0.3.0 -> 0.3.1
```

If one cannot reach X, the script fails: objects minted under that version could never be migrated. Ask for the
missing step in DAPPER; don't merge the vendoring without it. The test suite checks the same thing
(`tests/test_dapper_migration.py`).

## What a migration does

A migration is a **run**: a row in `dapper_migrations`, with an id such as `mig_01a2…`. It always targets the
vendored version.

A run is **planned** first. Planning is a dry run that computes everything an apply would do and writes only the
run's report. You review the report, then **apply** the run. Planning and applying walk the same phases, in this
order, over the whole store.

A migration always covers everything. Converting one document can change ids that documents in other collections
reference, so collections are never migrated one at a time.

### 1. Results-collection releases

Every published release of a results collection (such as PIGEAN) is checked under the current DAPPER, in two parts.

**The Activities of its mint contexts.** Its served claims point at these Activities through `was_generated_by`.
If a mint context's Activity would get a new id, the release is **blocked**:

- its claims are left as they are;
- the release must be published again from its source.

**Its own records.** These are the ResultCollection, Datasets, Files and publication Activity. If they no longer
mint the same ids, the release is marked **republish**:

- its claims are still migrated;
- the release should be published again from its source when convenient.

Result rows and mint contexts are keyed by these ids, so the service does not re-mint them itself.

### 2. Served collection claims

A results collection renders claims from its rows on demand, and records each claim the first time it is served
(`result_claims`). Every recorded claim is rendered again with the current DAPPER, with one of four outcomes:

- **same**: the id is unchanged; nothing to do.
- **migrated**: the id changed, *and the change is explained*. The fresh render is re-minted with each archived
  version's identity module, and one of them reproduces the recorded id exactly. So the template, the row and
  the result file are unchanged, and only DAPPER moved. The migration then:
  - stores the new claim and its data-plane objects (Propositions, EvidenceItems, ValueLocators, ClaimScores);
  - records the new claim in `result_claims`;
  - stores the old documents too, when they were never stored, so the old ids keep resolving to their exact
    bytes;
  - writes an alias for every id that changed.
- **drift**: the id changed and no vendored version explains it. The row, the template or the result file changed
  under the claim. It is not migrated, and is listed with an example. (Serving refuses such a claim anyway.)
- **cannot render**: the current DAPPER cannot render the template at all, for example because the template
  writes a slot the new release removed. Update the template in the collection's source and publish a new
  release.

### 3. Deposits

Every deposit is taken in the order received (deposits that migrations wrote are skipped):

1. **Rebuild the document.** The objects and edges it carried are put back together as one DAPPER document. A
   document is converted whole, because a step can create records or read one record to convert another.
2. **Find its version.** The version is the deposit's recorded `dapper_version`. For deposits from before versions
   were recorded, it is the newest vendored version under which every object validates and mints its own id.
3. **Rewrite replaced references.** References to ids already replaced (by phase 2, or by an earlier deposit)
   are rewritten to the new ids. References to records outside the document are declared as DAPPER `_external`
   ids.
4. **Convert.** DAPPER's `migrate()` runs every step from that version to the current one, re-mints, and runs
   DAPPER's identity and content checks.
5. **Validate.** The result is validated the way a new deposit is (`service/dapper_validation.py`).

Each deposit then gets one of these outcomes:

- **same**: already current, and it references nothing that was replaced.
- **converted** (`migrated`): steps ran. The converted document is stored as a new deposit written by this run,
  with:
  - `deposits.migration_id` set to the run;
  - `migrated_from` set to the original deposit;
  - an alias for every id that changed (reason `convert`).

  Converter notes, such as `account_kind set to APPRAISAL by rule; confirm it`, are listed in the report for
  someone to confirm.
- **re-minted for replaced references** (`cascade`): already current, but it cites ids this migration replaced,
  such as an account citing PIGEAN claims. It is re-minted with the new references, and its aliases have
  reason `cascade`.
- **refused**: the converter refused the document (it lists every problem), or the result is not valid. The
  deposit keeps its ids, and **its collection is blocked**: no deposit of a blocked collection is applied, so a
  collection is never half-migrated.

When a converted object was a member of an **open** object release, the open release now holds the new id
instead. An open release is not published, so this is the one in-place change a migration makes.

### 4. Object-collection releases

A closed release is immutable, so a collection whose current closed release lists replaced ids gets a **successor
release**:

- the run opens it under a version **you name** (there is no derived naming scheme);
- it fills the release with the new ids and the unchanged members;
- it records `dapper_profile` as the current version and `dapper_migration` in the release definition;
- it closes the release.

The successor's ResultCollection names the old one in `was_revision_of`, and becomes the collection's current
release. The old release still lists the old ids, which still resolve.

Each collection gets one of these outcomes: `unchanged`, `successor`, `blocked` (with the reason) or
`no_closed_release`. Outcomes are recorded in `collection_dapper_versions`.

### 5. Scan (planning only)

Every stored DAPPER-ID-1 object is minted under the current DAPPER. Each one counts as one of:

- **covered**: one of the phases above accounts for it;
- **replaced**: an earlier migration already replaced it (it has an alias);
- **republish**: a record of a results release that the release phase marked `republish`;
- **same**: it keeps its id;
- **not DAPPER-ID-1**: the legacy `local-dev-sha256-1` profile, which DAPPER releases do not affect;
- **uncovered**: its id would change, but no phase accounts for it.

Uncovered objects are the gap to look at before applying (see [Reading a plan](#reading-a-plan)). Use `--no-scan`
to skip the scan; it reads every object, at about a minute per half million.

## How an old id behaves afterwards

- `GET /v1/objects/<old id>` serves the stored document as it was published, plus:
  - `"id_status": "superseded"`;
  - `"deprecated_by": "<new id>"`, the newest replacement, which aliases reach in one hop.

  The object itself is not marked deprecated, only its id. The HTML page shows a banner that links to the new
  id.
- `GET /v1/objects/<old id>?follow=1` returns 307 to the new id.
- `GET /v1/objects/<new id>` lists `"supersedes": [<old ids>]`.
- GraphQL `claim(id: <old id>)` serves the stored old claim. A replaced claim is never rendered again; otherwise
  it would be refused as template drift. The admin claim inspector returns `supersededBy`.
- Queries (`runQuery`) serve the new ids from the moment the new DAPPER is deployed.
- Admin counts of served claims leave out the replaced ids.

## Running a migration

### From the admin console

1. Go to **DAPPER versions** (`/admin/dapper`). The page shows:
   - the vendored versions and the converter chain from each archived one;
   - objects and deposits by recorded version;
   - each collection's last outcome;
   - recent runs.
2. Click **Plan a migration**. The run plans in the API process and its page shows progress. A plan of a large
   store takes minutes: served claims are rendered and re-minted, a few hundred a second (see [Measured](#measured)).
3. Read the report ([Reading a plan](#reading-a-plan)).
4. Name a successor version for each object collection that needs one, then click **Apply**.
5. If the API restarts mid-run, the run shows as **stalled**. Click **Resume** to apply it again (or **Plan again**
   for a plan that stalled). A cancelled or failed apply resumes the same way. An apply continues from the cursor
   its last heartbeat recorded; repeating work it had already done changes nothing.

Planning, applying and cancelling are `admin_write` actions, audited in `admin_auth_events` as
`dapper_migration_*`.

### From the command line

`scripts/dapper_migrate.py` runs the same code in-process, against SQLite (`--db`) or the MySQL database in
`CLAIMS_MYSQL_*`:

```sh
.venv/bin/python scripts/dapper_migrate.py status --db scratch.db
.venv/bin/python scripts/dapper_migrate.py plan --db scratch.db --report plan.json        # prints a summary
.venv/bin/python scripts/dapper_migrate.py show mig_01a2... --db scratch.db [--json]
.venv/bin/python scripts/dapper_migrate.py apply mig_01a2... --db scratch.db \
    --release-version reveal-results=2026.12.1
.venv/bin/python scripts/dapper_migrate.py cancel mig_01a2... --db scratch.db
```

On MySQL, `apply` refuses to run without `--confirm-mysql`, because that is a deployment's live database. Only one run
plans or applies at a time; a stalled run doesn't count.

The `odore` CLI has no migration command. The admin API accepts only the console's signed assertions, and
`odore` logins are publisher tokens. Adding one would mean admin-scoped CLI tokens, a decision not yet made.

## Reading a plan

| The plan shows | What it means | What to do |
|---|---|---|
| `problems` under versions | An archived version has no converter step to the current one | Get the step into DAPPER and vendor again. Nothing can be applied until then |
| Served claims `migrated` | Ids that change only because DAPPER moved | Nothing; applying aliases them |
| Served claims `drift` | Recorded claims that their rows no longer reproduce | Find out what changed in the collection (row, template, result file). These claims stay as they are |
| Served claims `cannot render` | A template that the current DAPPER rejects | Update the template in the collection's source and publish a new release |
| Release `republish` | A results release whose own records mint new ids | Its claims are migrated anyway. Publish the release again from its source under the current DAPPER |
| Release `blocked` | A results release whose mint-context Activities mint new ids | Publish it again from its source. Its claims are not migrated |
| Deposits `refused` | The converter cannot carry a document over faithfully. Every problem is listed | Fix the content with its depositor (deposit a corrected document), or ask for a converter change in DAPPER. The deposit's collection is blocked until then |
| Converter notes | Values the converter set by rule, such as `account_kind` | Have the collection's owner confirm them, and correct any wrong ones by depositing a corrected document |
| Object release `successor` | A closed release whose members change ids | Name its successor version at apply time |
| Object release `blocked` | One of the collection's deposits was refused | See the refusals |
| Scan `uncovered` | Objects whose ids would change that no deposit or served claim accounts for | Usually data-plane objects that a release's ingest stored but that were never served as a claim. They keep their ids and resolve as they are; a later serve stores the current version. Look at the samples before applying |

## When DAPPER releases: the order of operations

QA and prod each have their own database (since 2026-12-11). Apply each migration to each of them, with that
deployment's console.

1. **In DAPPER:** the release ships its converter step, with fixtures of the previous release and tests.
2. **Vendor it:** run `scripts/vendor_dapper.py --dapper ~/src/research/dapper --ref <tag>`. It must report a chain
   from every archived version. Move the fixtures and version literals over, and run the test suite.
3. **Move the producers together:** REVEAL, reveal-claims and the collection sources (`dapper_profile`). Each
   service accepts only deposits for its own vendored version, so the claims service and REVEAL deploy together.
4. **Rehearse on a copy:** plan, apply and plan again on a scratch copy of the data. The second plan must show
   nothing left to migrate (`migrated` 0, `refused` and `drift` explained). Never connect a rehearsal to the shared
   database.
5. **Run the SQL migrations** on the shared database (`scripts/migrate.py`; 016 creates the migration tables).
   They are additive, so the build still running keeps working.
6. **Deploy to QA** the claims service with the new DAPPER, together with REVEAL.
7. **Plan on QA** from the console and review the report. Then name the successor versions and **apply**.
8. **Deploy to prod.** Until prod runs the new build, the old build can still record claims and deposits under
   the old version. So once prod is deployed, **plan and apply again**: the run picks up only what is new.
9. **Follow up:** collection owners set `dapper_profile` to the new version in their sources and publish again any
   release the plan marked `republish` or `blocked`. Confirm the converter notes.

   Publishing a release again makes a new release, with new Activities, so the claims it serves get new ids, as
   any new release's claims do. They are not aliased to the migrated claims of the old release: those stay
   resolvable, and keep being what citations of the old release point at. Queries serve the new release's
   claims once it is current.

## Guarantees and limits

- **Additive.** A migration stores new objects, deposits, aliases, version records and successor releases. It
  never edits or deletes a stored object, a deposit or a closed release. The one exception is the membership of
  an open object release. So an older build reading the same database keeps working, and an old id stays
  resolvable for as long as the database exists.
- **Idempotent and resumable.**
  - Every write is keyed by content ids, so running it again changes nothing.
  - Each deposit, and each batch of served claims, is one transaction.
  - A deposit converted once (`migrated_from`) is never converted again.
  - An apply resumes from its cursor; repeating work is harmless.
- **One run at a time.** A run whose heartbeat is older than 3 minutes counts as stalled, and can be resumed.
- **Explained or refused.** A served claim is migrated only when an archived identity reproduces its recorded id.
  A deposit is migrated only when DAPPER's converter accepts it and the result validates as a deposit. Everything
  else stays as it is and is listed.
- **Not covered:**
  - Objects minted with the legacy `local-dev-sha256-1` profile (the legacy PIGEAN load). Their ids don't come
    from DAPPER.
  - The legacy index tables (`pigean_*`) and claims registered by REST `index_hints`. Both keep their old ids.
  - Objects stored outside any deposit and never served. They keep their ids (see "Scan `uncovered`").
- **Not yet run on MySQL.** The test suite runs on SQLite, and migration 016 has not been applied to a MySQL
  database. Rehearse on a MySQL copy before applying to the shared database.

## Tables

All are created by `schema/migrations/016_dapper_migrations.sql`, and mirrored for SQLite in `service/db.py`.

| Table | Holds |
|---|---|
| `dapper_migrations` | One row per run: target version, state (`new`, `planning`, `planned`, `applying`, `applied`, `failed`, `cancelled`), phase and cursor, the plan and apply reports, the successor versions given, heartbeat, cancel flag, error |
| `object_id_aliases` | `(old_id, to_version) → new_id`, with `from_version`, `reason` (`remint`, `convert`, `cascade`, `chain`) and the run. When a migration replaces an id that an earlier alias pointed at, the earlier old id gets a `chain` alias to the newest id |
| `object_versions` | The DAPPER version each object was minted under. Written by deposits, by serving collection claims and by migrations |
| `collection_dapper_versions` | Each collection release's outcome per version: `unchanged`, `migrated` (with `successor_version` for object collections) or `blocked`, with the detail |
| `deposits.dapper_version`, `migration_id`, `migrated_from` | The version a deposit was checked under. For a deposit a migration wrote: the run, and the deposit it converted |

## Decisions

- Deposits name their DAPPER version explicitly.
- DAPPER owns the per-release converters; the claims repository vendors and runs them.
- Every DAPPER release ships a migration, and the repository applies them in order to bring every object to the
  current DAPPER (2026-12-06).
- A migrated collection's successor release takes the version its owner chooses; no derived naming scheme.
- Old ids are never deleted or rewritten; they point at their replacement.

## Measured

On a copy of the local scratch database, moving from 0.3.0-a1 to 0.3.1:

On 2026-12-07, on a copy of the local scratch database, moving from 0.3.0-a1 to 0.3.1. The copy held 470,468
stored objects, the PIGEAN fixture release `2026.11.0` with 92,135 served claims, and two REVEAL deposits in the
open `reveal-demo` release.

| Step | Time | Result |
|---|---|---|
| Plan, with scan | 4 min 32 s | 92,135 claims migrated, all explained by the 0.3.0-a1 identity; drift 0; ids replaced: 92,135 Claims and 129,926 EvidenceItems. 2 deposits converted, each ScientificAccount given `account_kind: APPRAISAL` by rule. `pigean 2026.11.0` marked `republish` (its Dataset and publication Activity mint new ids). Uncovered: 0 besides those two records |
| Apply | 6 min 37 s | 222,063 aliases written; both deposits converted; the open release now holds the new account ids |
| Plan again | about 4 min | Nothing left: claims `same` 92,135 and `already` 92,135, deposits `already` 2, uncovered 0 |

Served claims run at roughly 350 a second when planning and 230 a second when applying.
