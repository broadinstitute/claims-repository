import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { adminBypass, allowedAdmin, allowedUser, normalizeEmail, orgKeyFrom, safeReturn, validOrgKey, validRole } from "../src/lib/admin/policy";

const ADMINS = "chase@broadinstitute.org,cyakabos@broadinstitute.org";
const src = (file: string) => readFileSync(path.resolve("src", file), "utf8");

test("any verified Google account may sign in to the site; that admits no one to the console", () => {
  for (const email of ["someone@gmail.com", "Researcher@Example.org", "chase@broadinstitute.org"]) {
    assert.equal(allowedUser(email, true), true, email);
  }
  for (const [email, verified] of [["someone@gmail.com", false], ["someone@gmail.com", "true"], ["someone@gmail.com", undefined],
    ["", true], [null, true], ["not-an-email", true], ["a b@example.org", true]] as const) {
    assert.equal(allowedUser(email, verified), false, `${email} ${verified}`);
  }
  // A verified non-admin signs in, and is still refused by the console's own check.
  assert.equal(allowedUser("someone@gmail.com", true), true);
  assert.equal(allowedAdmin("someone@gmail.com", true, ADMINS), false);
  assert.equal(allowedAdmin("chase@broadinstitute.org", true, ADMINS), true);
  // The development bypass stays development-only for the user pages too.
  assert.equal(adminBypass({ ADMIN_DEV_BYPASS: "true", NODE_ENV: "production" }), false);
});

test("the console checks ADMIN_EMAILS on every request, not at sign-in", () => {
  const auth = src("lib/auth.ts");
  // adminAccess() applies allowedAdmin to ADMIN_EMAILS per call; sign-in only requires a verified email.
  assert.match(auth, /export async function adminAccess\(\)[\s\S]*?allowedAdmin\(admin\.email, admin\.verified, process\.env\.ADMIN_EMAILS\)/);
  assert.match(auth, /async signIn\(\{ account, profile \}\)[\s\S]*?allowedUser\(email, p\.email_verified\)/);
  assert.match(auth, /pages: \{ signIn: "\/signin", error: "\/signin" \}/);
  // The console layout and the admin API proxy (GET and POST) call adminAccess() and refuse when not allowed.
  const layout = src("app/admin/(console)/layout.tsx");
  assert.match(layout, /const access = await adminAccess\(\);\s*if \(!access\.allowed\) redirect\(/);
  const proxy = src("app/api/admin/[...path]/route.ts");
  const checks = proxy.match(/const access = await adminAccess\(\);\s*if \(!access\.allowed\) return fail\(/g) ?? [];
  assert.equal(checks.length, 2, "GET and POST each check adminAccess()");
  // /admin/device only forwards to /device; the admin route fallback there is gated by adminAccess() too.
  assert.match(src("app/admin/device/page.tsx"), /redirect\(code \? `\/device\?code=\$\{code\}` : "\/device"\)/);
  assert.match(src("app/(public)/device/page.tsx"), /const admin = await adminAccess\(\);\s*if \(admin\.allowed\)/);
  assert.match(src("app/(public)/account/actions.ts"), /const admin = await adminAccess\(\);\s*if \(!admin\.allowed\) throw error;/);
});

test("the public site never links the console", () => {
  for (const file of ["components/public/shell.tsx", "components/public/user-menu.tsx", "components/public/nav-links.tsx", "app/(public)/page.tsx", "app/(static)/about/page.tsx"]) {
    assert.doesNotMatch(src(file), /["'`]\/admin/, file);
  }
});

test("sign-in returns only to paths on this site", () => {
  for (const ok of ["/account", "/device?code=WDJBMJHT", "/device?code=WDJB-MJHT", "/collections/pigean/docs/guide", "/account/orgs/my-lab", "/"]) {
    assert.equal(safeReturn(ok), ok, ok);
  }
  for (const bad of ["https://evil.example/account", "//evil.example", "/\\evil.example", "/account\nx", " /account", "account",
    "/api/auth/signout", "/api", "/signin?next=/account", "/account/../admin", "/./x", "/device?code=<x>", "", undefined, null, 42,
    "javascript:alert(1)", "/%2F%2Fevil.example"]) {
    assert.equal(safeReturn(bad), "/account", JSON.stringify(bad));
  }
});

test("organization inputs are checked before anything is sent", () => {
  for (const ok of ["chase-yakaboski", "broad-dig", "lab.v2", "a", "a_b", "9lab"]) assert.equal(validOrgKey(ok), true, ok);
  for (const bad of ["", "-lab", ".lab", "Lab", "my lab", "a/b", "../x", "a".repeat(65), null]) assert.equal(validOrgKey(bad), false, String(bad));
  assert.equal(validRole("owner"), true);
  assert.equal(validRole("member"), true);
  for (const bad of ["admin", "Owner", "", null]) assert.equal(validRole(bad), false, String(bad));
  assert.equal(normalizeEmail("  Colleague@Example.ORG "), "colleague@example.org");
  for (const bad of ["", "colleague", "a@b", "a b@example.org", "a/b@example.org", "a@example.org/remove", "a?x@example.org", null]) {
    assert.equal(normalizeEmail(bad), null, String(bad));
  }
  assert.equal(orgKeyFrom("Broad DIG Lab"), "broad-dig-lab");
  assert.equal(orgKeyFrom("  Équipe Génomique! "), "equipe-genomique");
  assert.equal(validOrgKey(orgKeyFrom("x".repeat(80))), true);
});

test("the server signs user calls with their own purposes; the browser never sees the secret", () => {
  const api = src("lib/account/api.ts");
  assert.match(api, /^import "server-only";/);
  assert.match(api, /assertion\(user\.email, purpose, \{ email: user\.email, email_verified: true, name: /);
  for (const purpose of ["user_read", "user_write", "device_approve"]) assert.match(api, new RegExp(`"${purpose}"`));
  assert.match(src("lib/admin/gateway.ts"), /^import "server-only";/);
  assert.doesNotMatch(src("app/api/me/route.ts"), /assertion\(|gateway|CLAIMS_ADMIN_GATEWAY_SECRET/);
});
