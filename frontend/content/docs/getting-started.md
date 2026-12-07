# Getting started

OpenDORE (Open Digital Object Registry & Exchange) is a registry of content-addressed DAPPER objects, organised into collections. A results collection mints DAPPER claims from a method's output files, and an objects collection holds DAPPER objects that someone has deposited.

## What OpenDORE holds

Every object has an id computed from its content, such as `dapper:Claim.0PUXfudRsecDkqiSX_8TONtcwuQrIP2n`. The same content always gets the same id, so an id can be cited and checked later.

Objects are grouped into collections. A collection has a short key (for example `pigean`) and a series of releases. There are two kinds:

| Kind | A release is built from | What a query returns |
| --- | --- | --- |
| Results (`files`) | A method's result files. They stay where their owner keeps them, and the repository indexes them. | Result rows, each with the DAPPER claims that state it. A claim is minted the first time a query serves it. |
| Objects (`objects`) | DAPPER objects deposited into an open release, which is then closed | The stored DAPPER documents |

Each collection belongs to an organization: a person's personal organization, or a team. See [Organizations](/docs/organizations).

## Browse and query a collection

You can read without signing in. Start from the collection list on the site, or from the API:

```bash
curl -s '{{api}}/v1/collections'
```

Every collection describes itself: its datasets, metrics and what they mean, its claim templates and its queries.

```bash
curl -s '{{api}}/v1/collections/pigean'
```

The query catalog lists every query the repository answers. For each query it gives the parameters, the values they take, and a request you can send as it is:

```bash
curl -s '{{api}}/v1/queries'
```

[Querying](/docs/querying) explains the catalog, REST and GraphQL calls, and what a result row and a claim contain.

## Publish your own

All uploads go through the `odore` command-line tool. The website never takes uploads.

1. Install the CLI and sign in with `odore login` ([CLI](/docs/cli)).
2. Write the collection's directory: a `collection.yaml`, plus query templates and, for a results collection, claim templates. See [Writing query templates](/docs/query-templates) and [Writing claim templates](/docs/claim-templates).
3. Publish it:
   - a results collection with `odore release plan` and `odore release publish --api`;
   - an objects collection with `odore objects register` and `odore objects deposit`.
4. Optionally add pages of documentation for the collection ([Collection docs](/docs/collection-docs)).

New collections go into your personal organization unless you name another one with `--org`.

> New: needs the current CLI and API. Organizations, `--org`, collection docs and sign-in with any Google account arrive with this change.

Each collection declares the prefixes its identifiers use, such as `HGNC.SYMBOL` or `KPN.TRAIT`. See [Prefixes](/docs/prefixes).

## Sign in on the site

Signing in on the site is only needed to see your own work. Use any Google account at `{{site}}/signin` ([sign in](/signin)).

Your account page, `{{site}}/account` ([account](/account)), lists:

- your organizations, and the people in each;
- the collections in those organizations, including releases that are still open.

From there you can create a team organization and add people to it. The same Google account approves your CLI sign-ins at `{{site}}/device`.

## Where to read more

The repository's own documentation covers operator detail:

- [Creating a collection](https://github.com/broadinstitute/claims-repository/blob/main/docs/creating-a-collection.md): the full walk-through, with PIGEAN as the example.
- [Collections](https://github.com/broadinstitute/claims-repository/blob/main/docs/collections.md): the design of results and objects collections.
- [Inputs and outputs](https://github.com/broadinstitute/claims-repository/blob/main/docs/inputs-and-outputs.md): what goes in and what comes out.
