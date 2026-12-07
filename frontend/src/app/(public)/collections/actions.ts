"use server";

import { revalidatePath } from "next/cache";
import { AccountError, accountPost } from "@/lib/account/api";
import { userAccess } from "@/lib/auth";
import { COLLECTION_KEY } from "@/lib/public/collection";
import type { StarResult } from "@/lib/public/stars";

// Star or unstar a collection for the person signed in on this request (contract B: POST
// /v1/account/collections/{key}/star | unstar, purpose user_write). The button says which state it wants rather
// than "toggle", so a repeated or delayed press cannot flip it back; both calls are idempotent on the API.

export type StarAnswer = { ok: true; result: StarResult } | { ok: false; signin?: boolean; message: string };

export async function setStar(key: string, star: boolean): Promise<StarAnswer> {
  if (typeof key !== "string" || !COLLECTION_KEY.test(key) || typeof star !== "boolean") return { ok: false, message: "Unknown collection." };
  const access = await userAccess();
  if (!access.signedIn) return { ok: false, signin: true, message: "Sign in to star collections." };
  try {
    const result = await accountPost<StarResult>({ email: access.email, name: access.name }, `collections/${encodeURIComponent(key)}/${star ? "star" : "unstar"}`, {});
    revalidatePath("/account");
    return { ok: true, result };
  } catch (error) {
    if (error instanceof AccountError && error.kind === "unavailable" && error.status === 404) return { ok: false, message: "Stars are not available on this registry yet." };
    return { ok: false, message: error instanceof AccountError ? error.message : "Could not save the star. Try again." };
  }
}
