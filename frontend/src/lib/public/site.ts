import "server-only";
import { headers } from "next/headers";

// The addresses pages show to people (in docs, query examples and curl lines), as opposed to CLAIMS_API_URL, the
// address this server uses to reach the API (which may be internal).

const QA_API = "https://api-qa.hugeampkpnbi.org/api/opendore";
const PRODUCTION_SITE = "https://claims-repository.vercel.app";

/** The public API base URL: CLAIMS_DOCS_API_URL, else the QA API. No trailing slash. */
export const publicApiBase = () => (process.env.CLAIMS_DOCS_API_URL || QA_API).replace(/\/+$/, "");

/** The site's origin for pages rendered on request: the request's own host. */
export async function requestOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!host || !/^[A-Za-z0-9.-]+(:\d+)?$/.test(host)) return staticOrigin();
  const forwarded = h.get("x-forwarded-proto");
  const proto = forwarded === "http" || forwarded === "https" ? forwarded : /^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? "http" : "https";
  return `${proto}://${host}`;
}

/** The site's origin for pages built ahead of time (no request): CLAIMS_SITE_URL, else the production site. */
export const staticOrigin = () => (process.env.CLAIMS_SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : PRODUCTION_SITE)).replace(/\/+$/, "");
