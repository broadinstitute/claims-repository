# Getting started

OpenDORE stores scientific data and claims as persistent digital objects using the DAPPER schema. You can deposit existing objects or create claims from analysis results, then publish them in a collection for others to browse and query.

## What OpenDORE holds

Each object's identifier is computed from the fields that define its identity, for example `dapper:Claim.0PUXfudRsecDkqiSX_8TONtcwuQrIP2n`. Matching identity fields produce the same identifier. Use it to retrieve and cite the object.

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

The collection record lists its datasets, metric definitions, claim templates and queries.

```bash
curl -s '{{api}}/v1/collections/pigean'
```

The query catalog lists available queries with their parameters, accepted values and example requests:

```bash
curl -s '{{api}}/v1/queries'
```

[Querying](/docs/querying) explains the catalog, REST and GraphQL calls, and what a result row and a claim contain.

## Publish a collection

Use the `odore` command-line tool to upload objects and publish collections.

1. Install the CLI and sign in with `odore login` ([CLI](/docs/cli)).
2. Create a directory containing `collection.yaml` and query templates. For a results collection, include claim templates too. See [Writing query templates](/docs/query-templates) and [Writing claim templates](/docs/claim-templates).
3. Publish it:
   - a results collection with `odore release plan` and `odore release publish --api`;
   - an objects collection with `odore objects register` and `odore objects deposit`.
4. Optionally add pages of documentation for the collection ([Collection docs](/docs/collection-docs)).

New collections go into your personal organization unless you name another one with `--org`.

Organizations, `--org` and collection docs require a CLI and API version that supports them. Update older installations before using these features.

Each collection declares the prefixes its identifiers use, such as `HGNC.SYMBOL` or `KPN.TRAIT`. See [Prefixes](/docs/prefixes).

## Sign in on the site

Sign in with a Google account at `{{site}}/signin` ([sign in](/signin)) to manage your collections and organizations.

Your account page, `{{site}}/account` ([account](/account)), lists:

- your organizations, and the people in each;
- the collections in those organizations, including releases that are still open.

From there you can create a team organization and add people to it. The same Google account approves your CLI sign-ins at `{{site}}/device`.

## Operator documentation

For collection setup and service administration:

- [Creating a collection](https://github.com/broadinstitute/claims-repository/blob/main/docs/creating-a-collection.md): the full walk-through, with PIGEAN as the example.
- [Collections](https://github.com/broadinstitute/claims-repository/blob/main/docs/collections.md): the design of results and objects collections.
- [Inputs and outputs](https://github.com/broadinstitute/claims-repository/blob/main/docs/inputs-and-outputs.md): what goes in and what comes out.
