"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AccountError, accountPost, adminDevicePost, devicePost, type DeviceDecision, type SignedInUser } from "@/lib/account/api";
import { normalizeEmail, normalizeUserCode, validOrgKey, validRole } from "@/lib/admin/policy";
import { adminAccess, userAccess } from "@/lib/auth";

// Server actions for the account pages: each checks who is signed in on this request, validates its input, and
// calls the API from this server with a signed assertion. Next refuses a server action whose Origin is not this
// site, so a cross-site form cannot call them.

export type ActionState = { ok: boolean; message: string; field?: string } | null;

async function signedIn(): Promise<SignedInUser> {
  const access = await userAccess();
  if (!access.signedIn) redirect("/signin?next=/account");
  return { email: access.email, name: access.name };
}

const failure = (error: unknown, field?: string): ActionState => ({
  ok: false, field,
  message: error instanceof AccountError ? error.message : "Something went wrong. Try again.",
});

export async function createOrganization(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await signedIn();
  const name = String(form.get("name") ?? "").trim().replace(/\s+/g, " ");
  const key = String(form.get("key") ?? "").trim().toLowerCase();
  if (!name || name.length > 120) return { ok: false, field: "name", message: "Give the organization a name (up to 120 characters)." };
  if (!validOrgKey(key)) return { ok: false, field: "key", message: "The key is 1 to 64 lower-case letters, digits, dots, dashes or underscores, starting with a letter or digit." };
  try {
    await accountPost(user, "organizations", { key, name });
  } catch (error) {
    if (error instanceof AccountError && error.kind === "conflict") return { ok: false, field: "key", message: `The key ${key} is taken. Choose another.` };
    return failure(error);
  }
  revalidatePath("/account");
  redirect(`/account/orgs/${encodeURIComponent(key)}?created=1`);
}

export async function addMember(org: string, _: ActionState, form: FormData): Promise<ActionState> {
  const user = await signedIn();
  if (!validOrgKey(org)) return { ok: false, message: "Unknown organization." };
  const email = normalizeEmail(form.get("email"));
  const role = form.get("role");
  if (!email) return { ok: false, field: "email", message: "Enter an email address, such as name@example.org." };
  if (!validRole(role)) return { ok: false, field: "role", message: "Choose a role." };
  try {
    const result = await accountPost<{ email: string; role: string; added: boolean }>(user, `organizations/${encodeURIComponent(org)}/members`, { email, role });
    revalidatePath(`/account/orgs/${org}`);
    return { ok: true, message: result.added ? `Added ${email} as ${role}.` : `${email} is already a member; their role is ${result.role}.` };
  } catch (error) {
    return failure(error);
  }
}

export async function changeRole(org: string, email: string, _: ActionState, form: FormData): Promise<ActionState> {
  const user = await signedIn();
  const member = normalizeEmail(email);
  const role = form.get("role");
  if (!validOrgKey(org) || !member) return { ok: false, message: "Unknown member." };
  if (!validRole(role)) return { ok: false, message: "Choose a role." };
  try {
    await accountPost(user, `organizations/${encodeURIComponent(org)}/members/${encodeURIComponent(member)}/role`, { role });
    revalidatePath(`/account/orgs/${org}`);
    return { ok: true, message: `${member} is now ${role === "owner" ? "an owner" : "a member"}.` };
  } catch (error) {
    return failure(error);
  }
}

export async function removeMember(org: string, email: string, _: ActionState): Promise<ActionState> {
  const user = await signedIn();
  const member = normalizeEmail(email);
  if (!validOrgKey(org) || !member) return { ok: false, message: "Unknown member." };
  try {
    await accountPost(user, `organizations/${encodeURIComponent(org)}/members/${encodeURIComponent(member)}/remove`, {});
  } catch (error) {
    return failure(error);
  }
  revalidatePath(`/account/orgs/${org}`);
  // Removing yourself ends your access to the organization's page.
  if (member === user.email) redirect("/account");
  return { ok: true, message: `Removed ${member}.` };
}

export type DeviceState = { ok: boolean; message: string; status?: string; host?: string | null } | null;

export async function decideDevice(code: string, approve: boolean, _: DeviceState): Promise<DeviceState> {
  const access = await userAccess();
  const userCode = normalizeUserCode(code);
  if (!access.signedIn) redirect(`/signin?next=${encodeURIComponent(`/device${userCode ? `?code=${userCode}` : ""}`)}`);
  if (!userCode) return { ok: false, message: "Enter the 8 letters the CLI printed." };
  const user = { email: access.email, name: access.name };
  const path = `device/${userCode}/${approve ? "approve" : "deny"}`;
  try {
    let result: DeviceDecision;
    try {
      result = await devicePost<DeviceDecision>(user, path);
    } catch (error) {
      // An API without the account routes: an approved admin (checked on this request) decides on the admin route.
      if (!(error instanceof AccountError && error.kind === "unavailable" && error.status === 404)) throw error;
      const admin = await adminAccess();
      if (!admin.allowed) throw error;
      result = await adminDevicePost<DeviceDecision>({ email: admin.email, name: admin.name }, path);
    }
    return { ok: true, status: result.status, host: result.host ?? null, message: result.status === "approved" ? "Approved." : "Denied." };
  } catch (error) {
    if (error instanceof AccountError && error.kind === "missing") {
      return { ok: false, message: "This sign-in expired or was decided in the meantime. Run odore login again for a new code." };
    }
    return failure(error) as DeviceState;
  }
}
