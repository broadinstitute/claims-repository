# OpenDORE frontend

Next.js app for OpenDORE, the Open Digital Object Registry & Exchange (the claims repository), deployed on Vercel. It has two parts: the public site at the root (browsing, querying, docs, and for signed-in users their organizations and CLI sign-in approval), and the admin console (`/admin/*`, unlinked, ADMIN_EMAILS only).

```
src/app/
  (public)/                 pages rendered on each request (server-side session; API reads from the server):
    page.tsx                /  what OpenDORE is, the search box, the collections gallery
    collections/            /collections (?q=&kind=&org=) and /collections/<handle>: Overview, Query, Docs, Releases tabs
                            (/collections/<handle>/query, /docs, /docs/<page>, /releases; ?release=<version>)
    objects/[id]/           /objects/<dapper id>: the stored document laid out, lineage, collections
    search/                 /search?q=&class=&page=  (an id or a URL ending in one redirects to its object page)
    signin/                 /signin  Google sign-in for any verified Google account (?next=<same-site path>)
    account/                /account (organizations, my collections), /account/orgs/new, /account/orgs/<key>
    device/                 /device?code=  approve or deny one's own `odore login`
  (static)/                 pages built ahead of time (the header's user menu asks /api/me):
    docs/                   /docs and /docs/<slug>, from content/docs/*.md; /docs/pigean redirects to the PIGEAN docs
    about/                  /about
  admin/signin/             /admin/signin  Google sign-in for the console (ADMIN_EMAILS only get in)
  admin/(console)/          /admin, /admin/collections (+ /[ref], a collection's UUID or handle), /admin/register (add a collection), /admin/claims, /admin/keys (deposit keys), /admin/tables, /admin/activity
  admin/device/             redirects to /device
  api/auth/[...nextauth]/   NextAuth (Google)
  api/me/                   who is signed in (for the static pages' header); no API call
  api/admin/[...path]/      same-origin proxy to the claims admin API, with a signed assertion
                            (GET reads; POST only for collection registration (registration/check,
                            registration/jobs) and deposit keys (keys, keys/<key id>/revoke): JSON,
                            same origin, 16 KB)
content/docs/               the general docs pages (markdown; {{api}}, {{site}} placeholders)
src/components/ui/          shadcn/ui components (shared)
src/components/admin/       admin console building blocks (the public site reuses shared.tsx's components)
src/components/public/      public site building blocks: shell, user menu, collection cards and tabs, account forms
src/components/markdown.tsx markdown rendering (react-markdown + remark-gfm; no raw HTML, safe links, code with copy)
src/lib/public/             public API reads (server only), query examples, identifier helpers
src/lib/account/api.ts      the account API (/v1/account/*), signed per user (server only)
src/lib/auth.ts             NextAuth options, userAccess() (any verified Google account) and adminAccess() (ADMIN_EMAILS)
src/lib/admin/              admin API client (browser), gateway signing (server), access policy
```

See [docs/admin-console.md](../docs/admin-console.md) for the console's pages and access model.

## Public site

Every public page is a server component that calls the API's public routes with `CLAIMS_API_URL` (`src/lib/public/api.ts`): `GET /v1/collections`, `/v1/collections/<c>` (with `prefixes`), `/v1/collections/<c>/queries`, `/v1/collections/<c>/releases/<v>/members`, `/v1/objects`, `/v1/objects/search`, `/v1/objects/<id>` (with the presentation members `collections`, `links` and `links_by_collection`), `/v1/objects/<id>/lineage` and `POST /v1/objects:batchGet` (a read, used for the labels of referenced objects and to lay out a scientific account). No credential is sent and none reaches the browser. Pages render on each request (`force-dynamic`), so the build never calls the API.

The object page links each `dapper:` id to its own object page. It links any other CURIE only through the `links` (or `identifier_links`) and `links_by_collection` maps the API returns for that object, and never expands a prefix itself; without an entry the CURIE is shown as text. CURIEs inside referenced objects (a proposition shown on a claim's page, for example) are shown as text: their expansions belong to their own collections and appear on their own pages. An id the API redirects elsewhere (provenance hosted by another service) is shown as a link to that location.

## Run locally

```bash
npm ci
cp .env.example .env.local   # fill in AUTH_SECRET and CLAIMS_ADMIN_GATEWAY_SECRET (openssl rand -hex 32)
npm run dev                  # http://localhost:3000 (public site), http://localhost:3000/admin
```

The API must run with the same gateway secret:

```bash
CLAIMS_ADMIN_GATEWAY_SECRET=<same value> \
  ../.venv/bin/python -m uvicorn service.app:app --port 8100 --app-dir ..
```

Google sign-in uses the claims repository's own OAuth client. Put `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` in `.env.local`; the client must allow `http://localhost:3000/api/auth/callback/google`. Or set `ADMIN_DEV_BYPASS=true` to skip sign-in under `next dev`.

The Keys page (`/admin/keys`) issues, lists and revokes deposit keys, which depositors send as `X-API-Key` on `POST /v1/deposits`. A key is shown once, when it is issued; the console keeps it only in that page's memory and the API stores only its SHA-256.

To try Add collection locally, also start the API with `CLAIMS_COLLECTION_ROOTS` set to the directory that holds the collection, for example a local kpn-dapper-toolkit checkout (`CLAIMS_COLLECTION_ROOTS=$HOME/src/kpn-dapper-toolkit`). Separate several directories with `:`. Without it the page explains what to set, and registration stays off.

## Checks

```bash
npm test          # access policy, proxy path/origin rules, public identifier and link helpers
npm run typecheck
npm run build
```

## Deploy (Vercel)

Production: **https://opendore.vercel.app** (Vercel project `chase-yakaboskis-projects/claims-repository`), which calls the prod API; `claims-repository.vercel.app` redirects to it. The project's `staging` environment, **https://opendore-staging.vercel.app**, calls the QA API and is behind Vercel Authentication. A push to `main` deploys Production and a push to `staging` deploys staging (`.github/workflows/frontend-deploy.yml`). On Vercel, `CLAIMS_API_URL` and `CLAIMS_ADMIN_GATEWAY_SECRET` have one value per environment; the other variables are shared. Deploy from this directory with `vercel deploy --prod` (CLI 47.2.2 or later); `.vercelignore` keeps local env files out of the upload.

For a new deployment: framework Next.js (`vercel.json`). Set the production environment variables listed in [docs/admin-console.md](../docs/admin-console.md#configuration); `NEXTAUTH_URL` is not needed on Vercel, where NextAuth uses the request host. Then add `<production URL>/api/auth/callback/google` to the Google client's authorized redirect URIs.
