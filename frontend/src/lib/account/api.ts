import "server-only";
import { apiBase, assertion, type Purpose } from "@/lib/admin/gateway";
import type { Role } from "@/lib/admin/policy";

// The claims API's user routes (/v1/account/...), called from this server only, never the browser. Each call carries
// a fresh two-minute assertion signed with the gateway secret: purpose user_read (GET), user_write (POST) or
// device_approve (CLI sign-in), subject the verified email, with email_verified and the person's name as claims.

const TIMEOUT_MS = 15_000;

export type SignedInUser = { email: string; name: string | null };

/** Why a call failed, in terms a page can act on. `unavailable`: the API has no account routes yet (or is down). */
export class AccountError extends Error {
  constructor(public status: number, public kind: "unavailable" | "missing" | "denied" | "invalid" | "conflict" | "config", message: string) {
    super(message);
  }
}

async function detailOf(response: Response): Promise<string | null> {
  try {
    const body = await response.json();
    if (typeof body?.detail === "string") return body.detail;
    if (Array.isArray(body?.detail)) return "The request was not valid.";
  } catch { /* not JSON */ }
  return null;
}

async function call<T>(method: "GET" | "POST", path: string, user: SignedInUser, purpose: Purpose, body?: unknown, root = "account"): Promise<T> {
  let response: Response;
  try {
    const token = await assertion(user.email, purpose, { email: user.email, email_verified: true, name: user.name ?? undefined });
    response = await fetch(`${apiBase()}/v1/${root}/${path}`, {
      method, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    if (error instanceof Error && /CLAIMS_ADMIN_GATEWAY_SECRET/.test(error.message)) {
      throw new AccountError(500, "config", "This site is not configured to call the registry's account API (CLAIMS_ADMIN_GATEWAY_SECRET).");
    }
    throw new AccountError(503, "unavailable", "The registry API could not be reached. Try again shortly.");
  }
  if (response.ok) return response.json() as Promise<T>;
  const detail = await detailOf(response);
  // A route the API does not have answers FastAPI's bare "Not Found": the account API is not deployed there yet.
  if (response.status === 404 && (detail === null || detail === "Not Found")) {
    throw new AccountError(404, "unavailable", "Accounts and organizations are not available on this registry yet.");
  }
  if (response.status === 401) throw new AccountError(502, "config", "The registry API did not accept this site's credentials (gateway secret, issuer or audience).");
  if (response.status === 404) throw new AccountError(404, "missing", detail ?? "Not found.");
  if (response.status === 403) throw new AccountError(403, "denied", detail ?? "You may not do that.");
  if (response.status === 409) throw new AccountError(409, "conflict", detail ?? "That is already taken.");
  if (response.status === 400 || response.status === 422) throw new AccountError(response.status, "invalid", detail ?? "The request was not valid.");
  throw new AccountError(response.status, "unavailable", detail ?? `The registry API answered ${response.status}.`);
}

export const accountGet = <T>(user: SignedInUser, path: string) => call<T>("GET", path, user, "user_read");
export const accountPost = <T>(user: SignedInUser, path: string, body: unknown = {}) => call<T>("POST", path, user, "user_write", body);
export const deviceGet = <T>(user: SignedInUser, path: string) => call<T>("GET", path, user, "device_approve");
export const devicePost = <T>(user: SignedInUser, path: string) => call<T>("POST", path, user, "device_approve", {});
/**
 * The same CLI sign-in calls on the admin routes (/v1/admin/api/device/...), for an API that has no account routes
 * yet. Call these only after adminAccess() allowed the person on this request (ADMIN_EMAILS).
 */
export const adminDeviceGet = <T>(admin: SignedInUser, path: string) => call<T>("GET", path, admin, "device_approve", undefined, "admin/api");
export const adminDevicePost = <T>(admin: SignedInUser, path: string) => call<T>("POST", path, admin, "device_approve", {}, "admin/api");

/** Runs a call and returns its value or the error, for pages that render either. */
export async function tryAccount<T>(read: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: AccountError }> {
  try { return { ok: true, value: await read() }; } catch (error) {
    if (error instanceof AccountError) return { ok: false, error };
    console.error("OpenDORE account call failed", error);
    return { ok: false, error: new AccountError(500, "unavailable", "The registry API returned something this page could not read.") };
  }
}

// --- shapes (contract section 3; only what the pages read) -------------------------------------------------------

export type Membership = { key: string; name: string; kind: "personal" | "team" | string; role: Role | string };
export type Me = { email: string; name: string | null; personal_org: string | null; is_admin: boolean; organizations: Membership[] };

export type OrgRef = string | { key: string; name?: string | null } | null | undefined;
export const orgKeyOf = (org: OrgRef) => (typeof org === "string" ? org : org?.key ?? null);
export const orgNameOf = (org: OrgRef) => (typeof org === "string" ? org : org?.name || org?.key || null);

export type AccountCollection = {
  key: string; title: string; kind: string; organization: OrgRef;
  current_release: string | null; state: string | null; last_activity_at: string | null;
};

export type Member = { email: string; name: string | null; role: Role | string; added_at: string | null; signed_in: boolean };
export type OrgDetail = Membership & { members: Member[]; collections: { key: string; title: string; kind: string }[] };

/** A pending CLI sign-in. The admin routes answer in camelCase; snake_case is accepted too. */
export type DeviceRequest = {
  userCode?: string; client?: string | null; host?: string | null; ip?: string | null; requestedAt?: string; expiresAt?: string;
  user_code?: string; requested_at?: string; expires_at?: string;
};
export type DeviceDecision = DeviceRequest & { status: "approved" | "denied" | string };
