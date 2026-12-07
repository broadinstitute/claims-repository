# Organizations

Every collection belongs to an organization, and the organization decides who may publish to it. You have a personal organization from your first sign-in, and you can create team organizations to publish with other people.

> New: needs the current CLI and API. Organizations, the account pages and `--org` arrive with this change. An API that predates it has no organizations.

## Your personal organization

The first time you sign in, on the site or by approving a CLI sign-in, OpenDORE creates your user and a personal organization.

- Its key is the part of your email before the `@`, made into a slug: `jane.doe@example.org` gets `jane-doe`.
- If that key is taken, it gets `-2`, `-3` and so on: `jane-doe-2`.
- You are its only owner. Nobody else can be added to a personal organization.

New collections go into your personal organization unless you say otherwise.

## Team organizations

Anyone who is signed in can create a team organization and becomes its first owner. Create one at `{{site}}/account/orgs/new` ([new organization](/account/orgs/new)).

An organization key has the same form as a collection key: lower-case letters, digits, `.`, `_` and `-`, starting with a letter or digit, at most 64 characters. A key that is taken is refused.

### Owners and members

| Role | Can |
| --- | --- |
| `member` | Publish to the organization's collections: register, deposit, open and close releases, publish results releases, and push collection docs. |
| `owner` | Everything a member can, plus add and remove members and change roles. |

An organization always keeps at least one owner. Removing or demoting the last owner is refused.

### Adding people

Owners manage members at `{{site}}/account/orgs/KEY`, where `KEY` is the organization's key. Add a person by their Google email. They do not need to have signed in yet: the membership is waiting for them when they first do. The members list shows who has signed in.

## Which organization a new collection lands in

A collection's organization is set when the collection is first created, by whichever command creates it:

- `odore objects register` or `odore objects deposit`;
- `odore release publish --api`.

Each of these takes `--org KEY`. Without it, the collection goes into your personal organization. The organization must exist and you must be a member of it.

```bash
odore objects register "$HOME/src/my-collections/my-genesets" --api {{api}} --org my-lab
```

Once created, a collection stays in its organization. Naming a different organization with `--org` is refused (409), and so is `--org` on a legacy collection. Changing a collection's organization is an operator task.

`odore collection docs` also takes `--org`, but pushes docs only for a collection that already exists; there `--org` is checked against the collection's organization.

## Who may publish

A CLI token belongs to the Google account that approved its sign-in. A request that publishes, deposits, opens or closes a release, or pushes docs is allowed when one of these holds:

1. The collection has an organization, and you are a member of it (either role).
2. The collection is new, the request names an organization (`--org`, or your personal one by default), and you are a member of it. The collection is created in that organization.
3. The collection is a legacy collection (it has no organization) and your email is on the API's admin list.

Otherwise the API answers 403, with a message naming the collection's organization and how to be added: ask one of its owners to add you, on the site under Account, Organizations.

### Legacy collections

Collections published before organizations existed have no organization. Only the API's admins may publish to them. An operator can assign one to an organization with `scripts/assign_collection.py`.

### Deposit keys

Deposit keys (the `X-API-Key` header, used by services such as REVEAL) are not tied to organizations. A key may write to the collections it has been granted, as before.

## Where you see this

- `{{site}}/account` ([account](/account)): your organizations with your role in each, and the collections in them, including collections whose only releases are still open.
- Each collection's page on the site shows its organization.
- `odore whoami` lists your organizations.
- `GET {{api}}/v1/collections` and `GET {{api}}/v1/collections/pigean` include `organization: {key, name}`, or `null` for a legacy collection.

Related: [The odore CLI](/docs/cli), [Getting started](/docs/getting-started).
