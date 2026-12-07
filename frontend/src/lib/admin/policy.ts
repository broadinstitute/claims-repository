// Pure policy, shared by the server code and its tests.

/** Exact, case-insensitive, whitespace-trimmed membership in a comma-separated list. */
export function allowedAdmin(email: unknown, verified: unknown, list: string | undefined): boolean {
  if (typeof email !== "string" || verified !== true) return false;
  const wanted = email.trim().toLowerCase();
  if (!wanted) return false;
  return (list ?? "").split(",").map(e => e.trim().toLowerCase()).filter(Boolean).includes(wanted);
}

/**
 * Who may sign in to the site: any Google account whose email Google has verified. Signing in grants nothing by
 * itself: the admin console still requires allowedAdmin (ADMIN_EMAILS) on every request, and the API decides what
 * a user may see or change in their organizations.
 */
export function allowedUser(email: unknown, verified: unknown): boolean {
  if (typeof email !== "string" || verified !== true) return false;
  const value = email.trim();
  return value.length > 2 && value.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(value);
}

type Env = Record<string, string | undefined>;

/** Sign-in is skipped only by an explicit flag in `next dev`, never on Vercel or in a build. */
export function adminBypass(env: Env): boolean {
  return env.ADMIN_DEV_BYPASS === "true" && env.NODE_ENV === "development" && !env.VERCEL && !env.VERCEL_ENV;
}

// Collection keys and query names; job ids; deposit key ids; DAPPER migration ids. Kept in step with the admin API contract.
const KEY = "[a-z0-9][a-z0-9._-]{0,127}";
const JOB = "[A-Za-z0-9_-]{1,64}";
const KEY_ID = "key_[0-9a-f]{16}";
const TOKEN_ID = "tok_[0-9a-f]{16}";
// A CLI sign-in's user code as the API stores it: 8 of these 20 consonants, upper case, no dash.
const USER_CODE = "[BCDFGHJKLMNPQRSTVWXZ]{8}";
const DAPPER = "dapper:[A-Za-z]+\\.[A-Za-z0-9_-]{1,200}";
// A DAPPER migration run: "mig_", 12 hex digits of its start time in ms, then 12 random hex digits.
const MIGRATION = "mig_[0-9a-f]{24}";
const exact = (pattern: string) => new RegExp(`^${pattern}$`);

/** Admin API paths the browser may read through the proxy (GET, purpose admin_read). */
const READ_PATHS = [
  "me", "overview",
  "collections", `collections/${KEY}`, `collections/${KEY}/queries/${KEY}/example`,
  "claims", `claims/${DAPPER}`,
  "objects", "objects/classes", `objects/${DAPPER}`, "deposits", "accounts", `accounts/${DAPPER}`,
  "tables", "tables/[a-z_]{1,64}/rows", "activity",
  "registration/sources", "registration/jobs", `registration/jobs/${JOB}`,
  "keys", "tokens",
  "dapper", `dapper/migrations/${MIGRATION}`,
].map(exact);
export function readablePath(path: string): boolean {
  return READ_PATHS.some(re => re.test(path));
}

/** Admin API paths the browser may write through the proxy (POST, purpose admin_write). */
const WRITE_PATHS = ["registration/check", "registration/jobs", "keys", `keys/${KEY_ID}/revoke`,
  `keys/${KEY_ID}/grants`, `keys/${KEY_ID}/grants/${KEY}/withdraw`, `tokens/${TOKEN_ID}/revoke`,
  "dapper/migrations", `dapper/migrations/${MIGRATION}/(plan|apply|cancel)`].map(exact);
export function writablePath(path: string): boolean {
  return WRITE_PATHS.some(re => re.test(path));
}

/**
 * CLI sign-in paths, signed with their own purpose (device_approve), never admin_read or admin_write: GET looks a
 * pending sign-in up, POST approves or denies it. Kept out of READ_PATHS and WRITE_PATHS.
 */
const DEVICE_READ = exact(`device/${USER_CODE}`);
const DEVICE_WRITE = exact(`device/${USER_CODE}/(approve|deny)`);
export function deviceReadPath(path: string): boolean {
  return DEVICE_READ.test(path);
}
export function deviceWritePath(path: string): boolean {
  return DEVICE_WRITE.test(path);
}

/** A user code as typed or linked (any case, a dash or spaces) in the stored form, or null. */
export function normalizeUserCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.replace(/[\s-]/g, "").toUpperCase();
  return new RegExp(`^${USER_CODE}$`).test(code) ? code : null;
}

/** Where sign-in may return to: a console path on this site, never another origin. */
export function safeNext(next: unknown): string {
  if (typeof next !== "string" || !next.startsWith("/admin") || next.startsWith("//") || /[\\\s]/.test(next)) return "/admin";
  if (!/^\/admin(\/[A-Za-z0-9/_-]*)?(\?[A-Za-z0-9=&_-]*)?$/.test(next)) return "/admin";
  return next;
}

/** Writes accept JSON only (`application/json`, parameters such as charset allowed). */
export function jsonContentType(value: string | null | undefined): boolean {
  return typeof value === "string" && value.split(";")[0].trim().toLowerCase() === "application/json";
}

/**
 * Same-origin check for writes: the Origin header's host must equal the
 * request's Host exactly. The session cookie is the only browser credential,
 * so a missing or unparseable Origin is refused.
 */
export function sameOrigin(origin: string | null | undefined, host: string | null | undefined): boolean {
  if (!origin || !host) return false;
  let parsed: URL;
  try { parsed = new URL(origin); } catch { return false; }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  if (parsed.origin !== origin) return false;
  return parsed.host === host;
}

/** Where /signin may return to: a path on this site outside /api, never another origin. Default /account. */
export function safeReturn(next: unknown): string {
  if (typeof next !== "string" || !next.startsWith("/") || next.startsWith("//") || /[\\\s]/.test(next)) return "/account";
  if (!/^\/[A-Za-z0-9/_.-]*(\?[A-Za-z0-9=&_.%-]*)?$/.test(next) || /(^|\/)\.\.?(\/|\?|$)/.test(next)) return "/account";
  if (next === "/api" || next.startsWith("/api/") || next.startsWith("/signin")) return "/account";
  return next;
}

// Account (user API) inputs, checked before anything is signed and sent.
/** An organization key: the same pattern as a collection key, at most 64 characters. */
export const ORG_KEY = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const validOrgKey = (value: unknown): value is string => typeof value === "string" && ORG_KEY.test(value);
export const ROLES = ["owner", "member"] as const;
export type Role = (typeof ROLES)[number];
export const validRole = (value: unknown): value is Role => value === "owner" || value === "member";
/** An email to add to an organization, lower-cased; null when it is not one. */
export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@/?#\\]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email) ? email : null;
}
/** A suggested organization key for a name: "Broad Genomics Lab" -> "broad-genomics-lab". */
export function orgKeyFrom(name: string): string {
  return name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64).replace(/-+$/, "");
}
