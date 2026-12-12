# CLI login (device code)

> **Status (2026-12-06): built; open to any Google account.** `odore login`, `odore whoami` and
> `odore logout` work against QA. Anyone with a verified Google account approves their own sign-in on the
> site's `/device` page; the admin console still lists sign-ins under Keys, CLI sessions, and its
> `/admin/device` page redirects to `/device`. What a token may publish is decided per collection by the
> collection's organization ([Organizations](organizations.md)). `odore release publish ... --api qa` uses
> the token to publish a release into the deployed service
> ([Publishing to a deployed service](publishing-to-a-deployment.md)).

Publishing a collection to a shared deployment must say who did it, and not everyone may do it. The
`odore` CLI often runs on a remote server, sometimes driven by an agent, where no browser is
available. So it signs in with a **device code**, the flow of [RFC 8628](https://www.rfc-editor.org/rfc/rfc8628):
the CLI shows a link and a short code, a person approves it in a browser on any machine, and the CLI
receives a token.

## Decisions

| Question | Decision |
| --- | --- |
| Who may approve a login | Anyone with a verified Google account, for themselves (2026-12-06; until then only the console's admins). The token belongs to the email that approved it. |
| Which collections a login may publish | Those of the organizations its email belongs to; a new collection goes into the organization `--org` names, by default the user's personal one; a legacy collection (no organization) only as one of the API's admins (`CLAIMS_ADMIN_EMAILS`). See [Organizations](organizations.md). Every release records who published it. |
| Where approval happens | The site's `/device` page (any signed-in user). The admin console's `/admin/device` redirects there; its API routes keep working. |
| What the token is | An opaque random token whose SHA-256 alone is stored, like deposit keys, so it can be listed and revoked. Not a JWT. |
| Token lifetime | 30 days, then `odore login` again. Revocable at any time from the console or with `odore logout`. |

## The flow

```text
server$ odore login --api https://api-qa.hugeampkpnbi.org/api/opendore
  To sign in, open  https://opendore-staging.vercel.app/device
  and enter         WDJB-MJHT
  Requested from pigean-runner (203.0.113.7). The code expires in 10 minutes.
  waiting...
  Signed in as someone@broadinstitute.org. The token expires 2026-12-24.
```

```mermaid
sequenceDiagram
  participant CLI as odore CLI (server)
  participant API as claims API
  participant Console as the site (Vercel)
  participant You as you (browser, any machine)
  CLI->>API: POST /v1/auth/device {client, host}
  API-->>CLI: device_code, user_code, verification_uri, interval, expires_in
  CLI->>You: shows the link and the user code
  You->>Console: open /device, Google sign-in (any verified account)
  Console->>API: GET account/device/{user_code} (device_approve assertion, sub = your email)
  API-->>Console: requesting host, IP, time
  You->>Console: Approve
  Console->>API: POST account/device/{user_code}/approve (email from the assertion)
  loop every interval seconds
    CLI->>API: POST /v1/auth/device/token {device_code}
  end
  API-->>CLI: access_token, expires_in, email
```

## API

### Public routes

**`POST /v1/auth/device`** starts a login. The body is `{"client": "odore-cli/<version>", "host": "<hostname>"}`.

```json
{"device_code": "<43 url-safe characters>", "user_code": "WDJB-MJHT",
 "verification_uri": "https://opendore-staging.vercel.app/device",
 "verification_uri_complete": "https://opendore-staging.vercel.app/device?code=WDJB-MJHT",
 "expires_in": 600, "interval": 5}
```

**`POST /v1/auth/device/token`** is polled by the CLI with `{"device_code": "..."}`. Until the login is
decided it answers `400 {"error": "authorization_pending"}`. Polling faster than `interval` answers
`slow_down`, and the CLI adds 5 seconds to its interval. The other terminal errors are
`access_denied` and `expired_token`. On approval it answers once:

```json
{"access_token": "clp_<43 url-safe characters>", "token_type": "Bearer",
 "expires_in": 2592000, "email": "someone@broadinstitute.org", "token_id": "tok_<16 hex>"}
```

The device code is then consumed. Polling it again answers `expired_token`.

**`GET /v1/auth/whoami`** (Bearer token) answers `{email, organizations: [{key, name, kind, role}], token:
{token_id, expires_at}}` (with `token_id` and `expires_at` also at the top level, for older CLIs), or 401. It
makes the user's personal organization on first sight.

The link is the API's `CLAIMS_DEVICE_URL` (`CLAIMS_DEVICE_VERIFICATION_URL` is still read when the new name is
unset). A device page can approve only the codes of the API its site deployment calls, so each API names its
own site:

| API | `CLAIMS_DEVICE_URL` | Site deployment |
| --- | --- | --- |
| prod | `https://opendore.vercel.app/device` | Production |
| QA | `https://opendore-staging.vercel.app/device` | The Vercel project's `staging` environment. It is behind Vercel Authentication, so only members of the Vercel team can open it |

The code's default, `https://claims-repository.vercel.app/device`, redirects to the Production site.

**`POST /v1/auth/logout`** (Bearer token) revokes that token.

### Approval routes (the site's server only)

The site's server calls these with an HS256 assertion of the purpose **`device_approve`**, for any
signed-in user: `sub` is the approver's email, and `email_verified` must be true
([service/account.py](https://github.com/broadinstitute/claims-repository/blob/main/service/account.py)).
A separate purpose means a leaked account read or write assertion cannot approve a login.

- `GET /v1/account/device/{user_code}`: the pending request's host, IP, client and time, or 404 for an
  unknown, expired or decided code.
- `POST /v1/account/device/{user_code}/approve` and `POST /v1/account/device/{user_code}/deny`.

Approving makes the approver's user row and personal organization ([Organizations](organizations.md)).
The admin console's routes `/v1/admin/api/device/...` take the same purpose (the approver from the
assertion's `email`) and give the same answers; they keep working.

Token management stays in the admin console, on the `admin_read` and `admin_write` purposes:

- `GET tokens`: id, email, host, created, expires, last used and state, never a token or a hash.
- `POST tokens/{token_id}/revoke`.

### Publisher dependency

`require_publisher(request)` reads `Authorization: Bearer clp_...`, looks up its SHA-256, refuses
an expired or revoked token with one 401 answer, updates `last_used_at`, and returns
`{email, token_id}`. Publish routes depend on it, check the email against the collection's
organization (`service/orgs.py`), and record `published_by` and `token_id` on the release.

## Data (migration `010_device_login.sql`)

```sql
CREATE TABLE device_codes (
  device_code_sha256 CHAR(64) PRIMARY KEY,
  user_code CHAR(8) NOT NULL UNIQUE,         -- stored without the dash
  status VARCHAR(16) NOT NULL,              -- pending | approved | denied | consumed
  client VARCHAR(64), host VARCHAR(255), ip VARCHAR(64),
  requested_at DATETIME NOT NULL, expires_at DATETIME NOT NULL, last_polled_at DATETIME NULL,
  decided_by VARCHAR(320) NULL, decided_at DATETIME NULL,
  token_id VARCHAR(32) NULL                 -- set when the approved code is exchanged
);

CREATE TABLE publisher_tokens (
  token_id VARCHAR(32) PRIMARY KEY,         -- tok_<16 hex>, public
  token_sha256 CHAR(64) NOT NULL UNIQUE,
  email VARCHAR(320) NOT NULL,
  host VARCHAR(255) NULL,
  created_at DATETIME NOT NULL, expires_at DATETIME NOT NULL, last_used_at DATETIME NULL,
  revoked_at DATETIME NULL, revoked_by VARCHAR(320) NULL
);
```

The MySQL migration uses the repository's conventions (ascii_bin keys, utf8mb4). `service/db.py` creates
the same tables in SQLite. Per-collection scope comes from organizations (migration
`014_organizations.sql`, [Organizations](organizations.md)), not from these tables.

Audit rows go in `admin_auth_events`: `device_login_requested`, `device_login_approved`,
`device_login_denied`, `publisher_token_issued`, `publisher_token_revoked`. Each records the email and
the host.

## The site

- **`/device`**: any signed-in user. It takes the code (prefilled from `?code=`), then shows the
  requesting host, IP, client and time, with **Approve** and **Deny** and the warning: *Only approve a
  code you started yourself.* The token is yours: it publishes what your organizations may.
- **`/admin/device`** redirects to `/device`.
- **Keys page**: a **CLI sessions** table (email, host, created, last used, expires) with **Revoke**.
- **`policy.ts`**: adds the `device/...` and `tokens...` paths to the proxy, plus a `device_approve`
  assertion sent only from the device page's server action.

## CLI

| Command | What it does |
| --- | --- |
| `odore login [--api URL]` | Starts a login, prints the link and code, polls, and saves the token. |
| `odore login --no-wait` / `odore login --continue` | Prints the code and returns at once, saving the pending device code; `--continue` polls and finishes. Use it when an agent's command would time out before you approve. |
| `odore whoami` | The signed-in email, its organizations, and the token's expiry, checked against the API. |
| `odore logout` | Revokes the token on the server and removes it locally. |

The default `--api` is `$CLAIMS_API` or QA. Credentials are stored in
`~/.config/odore/credentials.json` (or `$XDG_CONFIG_HOME/odore/`) with mode `0600`, keyed by API base URL. While
that file does not exist, the file the CLI kept under its old name `claims` (`~/.config/claims/credentials.json`)
is read instead; anything saved goes to the new file. `CLAIMS_TOKEN` overrides
the file, for unattended runs. The CLI never prints a token.

## Security

- **Codes.** The user code is 8 characters from 20 consonants (`BCDFGHJKLMNPQRSTVWXZ`): about 2.6 × 10¹⁰
  values, no words, case-insensitive, with the dash ignored. A code expires after 10 minutes and works
  once. The API keeps at most 5 pending codes per IP. Looking a code up needs a signed-in user and the
  site's server, and approving someone else's code only gives them a token for the approver's own
  organizations.
- **Secrets.** The device code and the token are 32 random bytes each (`secrets.token_urlsafe`). Only
  their SHA-256 is stored, and comparisons are constant time. The `clp_` prefix keeps publisher tokens
  distinct from `clm_` deposit keys and easy for secret scanners to find.
- **Phishing.** Someone could send you a code they started themselves; approving it gives them a token
  that publishes as you. The approval page shows the requesting host and IP, the warning above is on the
  page, and every approval is audited.
- **One identity.** The approver's email comes from the signed assertion, never from the request body.
- **QA and prod have separate databases** (since 2026-12-11), so a token works only on the API that issued it,
  as deposit keys do. Sign in to each with its own `--api`.

## Tests

- **API (pytest, SQLite):** each RFC 8628 state (pending, slow_down, approved once, denied, expired,
  consumed); a purpose other than `device_approve` cannot approve; expired and revoked tokens are refused
  with the same 401; `whoami` and `logout`; the pending-code cap per IP; audit rows.
- **Console (vitest):** the policy allows the new paths and no others.
- **CLI:** login against an in-process API with a test approver; `--no-wait` and `--continue`; the
  credentials file mode; `CLAIMS_TOKEN`.
- **End to end:** `odore login --api qa` from a remote server against QA, approved in the console, then
  `odore whoami`.

## Using it

```bash
./bin/odore login                 # prints a link and a code; approve it on the site's /device page
./bin/odore login --no-wait       # for an agent: print the link and code, return at once ...
./bin/odore login --continue      # ... then finish after you approve
./bin/odore whoami
./bin/odore logout
```

`--api` takes `prod`, `qa` or a URL, on every command that has it. It defaults to `$CLAIMS_API`, else prod
(`https://api-prod.hugeampkpnbi.org/api/opendore`); QA is `https://api-qa.hugeampkpnbi.org/api/opendore`.
A login belongs to the API it was made on, so sign in to each one you publish to. The API was at
`/api/claims` before it became OpenDORE; the platform still routes that path to the same service, and a login
saved under it is used for `/api/opendore` on the same host, so nobody has to sign in again.

## Rollout

1. API routes, migration `010`, and tests, in this repository.
2. The console page, Keys table and policy, then a Vercel deploy. Set `CLAIMS_DEVICE_URL` in the
   API's environment (default `https://claims-repository.vercel.app/device`).
3. The CLI commands.
4. Sync into `dig-service-platform` (`claims/`), run `scripts/migrate.py` on Aurora, and deploy QA.
5. From the server: `odore login`, approve, `odore whoami`.

## Not in this step

- Tokens for machines with no person behind them. Today that is deposit keys.
