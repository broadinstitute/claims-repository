# The odore CLI

`odore` is the command-line tool for publishing to OpenDORE. It signs you in, registers collections, publishes results releases, deposits objects and pushes collection docs; the website never takes uploads.

## Install

The CLI runs from a clone of the repository, with Python 3.12. To read result files on S3 it also needs the AWS CLI, with credentials that can list and get those files.

```bash
git clone https://github.com/broadinstitute/claims-repository.git
cd claims-repository
python3 -m venv .venv
.venv/bin/pip install -r requirements-cli.txt
```

`bin/odore` runs the CLI (the Python package `odore_cli`) from that virtualenv. Put it on your `PATH` (from the clone's directory), or call `./bin/odore`:

```bash
export PATH="$PWD/bin:$PATH"
odore --help
```

`bin/odore` changes into the repository before it runs, so give collection directories as absolute paths.

Commands that build a release locally (`release plan`, `release publish`) keep a local working deployment: a SQLite file and a Parquet index directory. Set both once per shell. The CLI refuses the repository's own `claims.db`.

```bash
export CLAIMS_DB="$HOME/claims-local/claims.db" CLAIMS_INDEX_DIR="$HOME/claims-local/index"
```

## Sign in

```bash
odore login --api {{api}}
```

The CLI prints a link and a code, then waits. Open the link (`{{site}}/device?code=...`) in a browser on any machine, sign in with your Google account, check the code and the requesting host, and approve. Only approve a code you started yourself. The code expires after 10 minutes.

> New: needs the current CLI and API. Any Google account can approve its own sign-in.

If the command would time out before you approve (for example, when an agent runs it), split it in two:

```bash
odore login --api {{api}} --no-wait
```

```bash
odore login --api {{api}} --continue
```

The token lasts 30 days. It is saved in `~/.config/odore/credentials.json` (or `$XDG_CONFIG_HOME/odore/credentials.json`; mode 0600), one per API URL. If that file is missing, the CLI still reads a token saved by the older `claims` command in `~/.config/claims/credentials.json`. Set `CLAIMS_TOKEN` to use a token without the file, for unattended runs. The CLI never prints a token.

`--api` on `login`, `whoami` and `logout` takes a URL. Without it the CLI uses `$CLAIMS_API`, else the QA API. The `objects`, `release publish` and `collection docs` commands also accept `qa` as a shortcut for the QA API.

### See who you are

```bash
odore whoami --api {{api}}
```

It prints the signed-in email, the token's id and expiry, and where the token came from.

> New: needs the current CLI and API. `odore whoami` also lists your organizations and your role in each. It reads them from `GET {{api}}/v1/auth/whoami`, which answers `{email, organizations: [{key, name, kind, role}], token: {expires_at}}`.

### Sign out

```bash
odore logout --api {{api}}
```

This revokes the token on the server and removes it from the credentials file.

## Organizations and --org

Every collection belongs to an organization. When you first create a collection, the CLI puts it in your personal organization. To put it in a team organization you belong to, add `--org` with the organization's key.

> New: needs the current CLI and API. `--org` is accepted by `odore objects register`, `odore objects deposit`, `odore release publish --api` and `odore collection docs`.

`--org` chooses the organization only when the collection is new. After that the collection stays in its organization, and any member of that organization may publish to it; naming a different organization is refused (409). [Organizations](/docs/organizations) has the rules.

## Publish an objects collection

An objects collection (`kind: objects` in `collection.yaml`) holds DAPPER objects that you minted. Register its definition, deposit documents into a release, and close the release.

```bash
C="$HOME/src/my-collections/my-genesets"
odore objects register "$C" --api {{api}}
odore objects deposit "$C" 2026.12.0 --api {{api}} --from s3://my-bucket/genesets/ --limit 20
odore objects deposit "$C" 2026.12.0 --api {{api}} --from s3://my-bucket/genesets/ --close
odore objects status "$C" 2026.12.0 --api {{api}}
```

The first deposit is a trial of 20 documents. The second sends the rest, skipping those already sent, and closes the release.

`odore objects register DIR --api URL [--replace] [--org KEY]` checks the directory as `odore collection validate` does and sends the files its manifest names. It answers `registered`, `unchanged`, or refused (409) when a different definition is registered. `--replace` makes the new definition the one used for new releases; releases already opened keep theirs.

`odore objects deposit DIR VERSION --api URL --from SOURCE` registers the definition if needed, opens the release, and sends each document in parts. Its options:

| Option | What it does |
| --- | --- |
| `--from` | A directory or an `s3://` prefix holding the documents. Required. Default selection: every `*.dapper.yaml` under it. |
| `--manifest TSV` | Select documents by the TSV's `relative_path` column. A local file, an `s3://` URI, or a path under `--from`. |
| `--role ROLE` | With `--manifest`: only rows whose `role` column is ROLE. |
| `--skip-group NAME` | Leave out a document group, for example `c2m2_files`. Repeatable. |
| `--limit N` | Only the first N selected documents (a trial). |
| `--workers N` | Documents deposited in parallel (default 4). |
| `--part-mb MB` | At most this many MB of JSON per deposit (default 10). |
| `--carry-from VERSION` | Start the release with the members of this closed release, so only new or changed documents need depositing. |
| `--close` | Close the release after the last document. |
| `--state-file PATH` | Where sent documents are recorded (default `WORKDIR/COLLECTION-VERSION.sent`). |
| `--workdir DIR` | Where an `s3://` source is mirrored (default `~/.cache/odore/objects`). |
| `--key-env VAR` | Use the deposit key in environment variable VAR instead of the login. |
| `--org KEY` | The organization for a new collection (default: your personal one). New: needs the current CLI and API. |

A run that stops can be resumed by running the same command again. `odore objects close DIR VERSION --api URL [--key-env VAR]` closes a release on its own, and it then becomes the collection's current release.

Operator detail: [Depositing objects](https://github.com/broadinstitute/claims-repository/blob/main/docs/depositing-objects.md).

## Publish a results collection

A results collection mints claims from result files. You plan a release locally, then publish it into the service. The result files stay where they are. The release's Parquet index goes to a bucket you keep, which the service must be allowed to read; ask the operators to add your bucket.

```bash
C="$HOME/src/my-collections/my-method"
odore collection validate "$C"
odore release plan "$C" --version 2026.12.0
odore release publish "$C" 2026.12.0 --api {{api}} --index-to s3://my-bucket/claims-index --first 1
odore release publish "$C" 2026.12.0 --api {{api}} --index-to s3://my-bucket/claims-index --workers 4
```

The first publish sends one dataset. The release is not served until every dataset is in, so this is a safe check. The second run continues where the first stopped and records the release.

| Command | Options |
| --- | --- |
| `odore release plan DIR --version V` | `--where 'row_kind: metric > value'` (repeatable) bounds which rows are kept; `--only IBD,HEIGHT` includes only these dimension values. Reads no file contents. |
| `odore release publish DIR V` | `--api URL` (or `qa`) publishes into that service, and then `--index-to s3://bucket/prefix` is required. `--first N`, `--workers N`, `--workdir DIR`, `--allow-draft` (publish with TODOs left), `--quiet`, `--org KEY` (new: needs the current CLI and API). |

Without `--api`, `release publish` builds the release in the local deployment only, and `odore release status DIR V` reports its progress there.

Operator detail: [Publishing to a deployed service](https://github.com/broadinstitute/claims-repository/blob/main/docs/publishing-to-a-deployment.md) and [Creating a collection](https://github.com/broadinstitute/claims-repository/blob/main/docs/creating-a-collection.md).

## Push collection docs

```bash
odore collection docs "$HOME/src/my-collections/my-method" --api {{api}}
```

This sends every page listed under `docs:` in the collection's `collection.yaml`. The collection must already exist: register it, or start publishing its first release, before pushing docs on their own. `--org KEY`, if given, must name the collection's organization. `odore objects register` and `odore release publish --api` also send the pages when the manifest lists any. See [Collection docs](/docs/collection-docs).

> New: needs the current CLI and API.

## Run a query

```bash
odore query run pigean top-genes-with-sets --api {{api}} --var trait=KPN.TRAIT:0000505 --var library=cfde-inc-v2 --var topGenes=5 --no-claims
```

`--var name=value` is repeatable; values parse as JSON when they can. `--api` takes a URL here. `--no-claims` returns rows without serving claims. `--json` prints the raw response. `--async` runs a slow query as a background job and waits for it. Without `--api`, the query runs against the local deployment.

## Commands that work locally

These read your files or your collection directory and write nothing to a deployed service.

| Command | What it does |
| --- | --- |
| `odore sources check URI` | Read access, object count and versioning for an S3 prefix. |
| `odore collection init DIR --handle KEY --source URI --sample ROLE=PATH` | Draft a collection from sample files (`--dimension name=column`, `--method`, `--title`, `--traits`). |
| `odore collection validate DIR` | Check the manifest, templates and queries. Reads no data. |
| `odore templates generate DIR` | Write default claim templates (`--force` overwrites edited ones). |
| `odore vocab check DIR` | Check dimension values against the collection's mappings (`--write-template`, `--fill-from-suggestions SCORE`). |
| `odore provenance draft DIR V --name N --software S` | Write a starter DAPPER provenance document for a planned release. |
| `odore sources verify DIR V` | Compare a release's files with what was pinned when they were read. |
| `odore serve --port 8100` | Serve the local deployment over HTTP. |

`--db` and `--index-dir` go before the command (`odore --db FILE --index-dir DIR release plan ...`) and override `CLAIMS_DB` and `CLAIMS_INDEX_DIR`.
