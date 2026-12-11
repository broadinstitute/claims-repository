# Organizations

> **Status (2026-12-06): built, not yet on QA.** Users, personal and team organizations, the account API the
> site calls, and the publishing rule below. It needs migration `014_organizations.sql`. Existing collections
> belong to no organization until an operator assigns them.

Anyone with a verified Google account can sign in to the site and to the `odore` CLI. Which collections a
sign-in may change is decided by **organizations**: a collection belongs to one organization, and its members
publish to it.

## The model

| Thing | What it is |
| --- | --- |
| User | A verified Google email, stored lower case. Made the first time the site calls the account API for it, or the email approves a CLI sign-in. Records a name, when the site sends one, and when it was last seen. |
| Personal organization | Every user's own, made with the user. Its key is the email's local part as a slug (`chase.yakaboski@...` gives `chase-yakaboski`; `-2`, `-3`, ... when taken). The user is its only owner; no one else can be added. Its name is the user's name, or its key; never the email. |
| Team organization | Made by anyone signed in, who becomes its owner. Its key matches `[a-z0-9][a-z0-9._-]{0,63}` and is never reused. |
| Member | An email in an organization, as `owner` or `member`. An email may be added before that person has ever signed in. Owners add and remove members and change roles; an organization always keeps at least one owner. A member may remove themselves. |
| Collection | Belongs to at most one organization (`collections.organization`). One with none is a **legacy collection**: everything published before organizations existed. |

## Who may publish

An `odore login` token belongs to the email that approved its sign-in ([CLI login](cli-login.md)). Publishing a
file collection's release (`/v1/publish/...` `:begin`, `:check`, `datasets`, `:finish`), registering an object
collection (`objects/{c}:register`), depositing with a login, opening and closing an object release, and pushing a
collection's docs ([Collection docs](collection-docs.md)) are allowed when:

1. the collection has an organization and the email is a member of it, in any role; or
2. the collection is new: the request names an organization (the CLI's `--org`, by default the user's personal
   one), the email is a member of it, and the collection is then created in that organization. A file
   collection is created at `:begin`, an object collection at `:register`. Docs never create a collection; or
3. the collection is legacy (it exists with no organization) and the email is one of the API's admins:
   `CLAIMS_ADMIN_EMAILS` on the API (comma- or space-separated; `ADMIN_EMAILS` is read when it is unset). Unset
   means no admins.

Otherwise the answer is 403, naming the collection's organization and how to be added. Naming an organization
(`--org`) other than an existing collection's is 409, so a mistyped `--org` is not silently ignored.

**Deposit keys are unchanged.** A deposit key (`X-API-Key`, as REVEAL uses) still needs its grant for the
collection, from the admin console, whatever the collection's organization. Organizations decide only for logins.

The rule is enforced in the API (`service/orgs.py`), on every route above, inside the write's transaction for
deposits, opens and closes.

## On the site

- **`/account`**: your organizations and your collections: every collection in your organizations, plus each
  legacy collection you published, or opened or closed a release of.
- **`/account/orgs/new`**: create a team organization.
- **`/account/orgs/{key}`**: its members (and whether each has signed in) and collections; owners add and
  remove members and change roles.
- **`/device`**: approve or deny your own CLI sign-in.

The admin console (`/admin`) is separate: it keeps its own `ADMIN_EMAILS` check on every request.

## With the CLI

```text
odore login --api qa                                  # approve it on the site's /device page
odore whoami --api qa                                 # your email, organizations and token expiry
odore objects register $C --api qa --org my-lab       # a new collection, created in my-lab
odore release publish $C 2026.12.0 --api qa --index-to s3://... --org my-lab
odore collection docs $C --api qa                     # its docs pages
```

Without `--org`, a new collection goes into your personal organization. `--org` is checked, not needed, for a
collection that exists.

## The account API

Called only by the site's server, never a browser (`service/account.py`). Every request carries the server's
short-lived HS256 assertion (`service/admin_gateway.py`: the admin console's secret, issuer and audience) for any
signed-in user: `sub` is the verified email (lower-cased by the API), `email_verified` must be true, and `name`
may carry the user's name. Each route takes its own purpose, and no other: `user_read` for GET, `user_write` for
POST, `device_approve` for the device routes. These purposes open no admin route, and the admin purposes open no
account route. Responses are `no-store`.

| Route | Purpose | Answer |
| --- | --- | --- |
| `GET /v1/account/me` | user_read | `{email, name, personal_org, is_admin, organizations: [{key, name, kind, role}]}` (`is_admin`: on `CLAIMS_ADMIN_EMAILS`) |
| `GET /v1/account/collections` | user_read | `{collections: [{key, title, kind, organization, current_release, state, last_activity_at}]}` |
| `POST /v1/account/organizations` `{key, name}` | user_write | 201 `{key, name, kind: "team", role: "owner"}`; 409 when the key is taken |
| `GET /v1/account/organizations/{org}` | user_read | members only: `{key, name, kind, role, members: [{email, name, role, added_at, signed_in}], collections: [{key, title, kind}]}`; 403 for others, 404 unknown |
| `POST /v1/account/organizations/{org}/members` `{email, role}` | user_write | owners: `{email, role, added}` (`added` false when already a member; the role is then unchanged) |
| `POST /v1/account/organizations/{org}/members/{email}/role` `{role}` | user_write | owners: `{email, role}`; 409 for the last owner |
| `POST /v1/account/organizations/{org}/members/{email}/remove` | user_write | owners, or the member themselves: `{email, removed: true}`; 409 for the last owner |
| `POST /v1/account/collections/{key}/star`, `POST .../unstar` | user_write | `{collection, starred, stars}`; idempotent; 404 for an unknown collection ([Stars and trending](collections.md#stars-and-trending)) |
| `GET /v1/account/stars` | user_read | `{collections: [{key, title, kind, organization, stars, starred_at}]}`, newest star first |
| `GET /v1/account/device/{user_code}`, `POST .../approve`, `POST .../deny` | device_approve | as the admin console's device routes; the approver is `sub` |

In `GET /v1/account/collections`, `organization` is `{key, name}` or null, `current_release` is the current
release's ResultCollection id or null, `kind` is `files` or `objects`, and `state` is `published` (it has a
current release), `open` (an object collection whose only releases are open) or `empty` (registered, or a push
begun, with nothing released yet).

`GET /v1/auth/whoami` (a CLI token) answers `{email, organizations: [...], token: {token_id, expires_at}}`.

Public routes show a collection's organization as `{key, name}` (`GET /v1/collections`,
`GET /v1/collections/{c}`, GraphQL `collections { organization { key name } }`) and never an email.

## Data (`014_organizations.sql`)

```sql
users                (email PK, name, personal_org UNIQUE, created_at, last_seen_at)
organizations        (org_key PK, name, kind personal|team, created_by, created_at)
organization_members (org_key, email, role owner|member, added_by, added_at; PK (org_key, email))
collections.organization  NULL = legacy
```

The organization key column is `org_key` (`key` is a reserved word in MySQL). Changes are audited in
`admin_auth_events`: `user_created`, `organization_created`, `organization_member_added`,
`organization_role_changed`, `organization_member_removed`, `collection_assigned`.

## Operating it

1. **Every API build that reads a database must run this build before the site lets non-admins sign in.** An
   older build checks no organization: it lets any valid `odore login` token publish to any collection, and
   tokens are stored in the database. QA and prod have had separate databases since 2026-12-11, each read by
   one deployment: deploy it first, then open sign-in on the site that calls it.
2. Apply `schema/migrations/014_organizations.sql` (`scripts/migrate.py`) before deploying the build. It adds
   tables and one nullable column; the build before it keeps serving on the migrated database. But a release
   recorded by the older build (it rewrites the collection's row with `REPLACE`) drops that collection's
   organization: while an older build still reads the same database, publish only through the new one, and re-assign a
   collection that lost its organization.
3. Set `CLAIMS_ADMIN_EMAILS` on the API: the admins who may still publish to legacy collections. Unset, no one
   may until they are assigned.
4. Set `CLAIMS_DEVICE_URL` on the API to the device page of the site that calls it: prod
   `https://opendore.vercel.app/device`, QA `https://opendore-staging.vercel.app/device`.
5. Assign existing collections to organizations. The organization must exist: create it on the site first, and
   add its members. Then, for each collection:

   ```bash
   scripts/assign_collection.py pigean kpn                     # dry run: what would change
   scripts/assign_collection.py pigean kpn --apply
   ```

   On MySQL (a deployment's live database) the script refuses to run without `--confirm-mysql`. A collection already in
   another organization moves only with `--move`.
