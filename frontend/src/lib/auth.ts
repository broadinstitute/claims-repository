import "server-only";
import type { NextAuthOptions } from "next-auth";
import { getServerSession } from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import { adminBypass, allowedAdmin, allowedUser } from "./admin/policy";
import { auditEvent } from "./admin/gateway";

// Google only (the reveal-mechanisms pattern): the same Google OAuth client and
// JWT sessions with no database adapter. Any Google account with a verified
// email may sign in to the site (its account pages, CLI sign-in approval). The
// admin console is separate: adminAccess() checks the verified email against
// ADMIN_EMAILS on every request (console layout, /api/admin proxy), so signing
// in admits no one to it, and removing an address ends that admin's access at once.

const providers: NextAuthOptions["providers"] = [];
if (process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET) {
  providers.push(GoogleProvider({
    clientId: process.env.AUTH_GOOGLE_ID, clientSecret: process.env.AUTH_GOOGLE_SECRET,
    authorization: { params: { prompt: "select_account" } },
  }));
}

export const authOptions: NextAuthOptions = {
  providers,
  secret: process.env.AUTH_SECRET,
  session: { strategy: "jwt", maxAge: 12 * 60 * 60 },
  pages: { signIn: "/signin", error: "/signin" },
  callbacks: {
    async signIn({ account, profile }) {
      if (account?.provider !== "google") return false;
      const p = (profile ?? {}) as Record<string, unknown>;
      const email = typeof p.email === "string" ? p.email.trim().toLowerCase() : null;
      if (allowedUser(email, p.email_verified)) return true;
      await auditEvent("login_denied", email, "unverified email");
      return false;
    },
    async jwt({ token, account, profile }) {
      // Only a verified OAuth callback sets identity; client session updates are ignored.
      if (account && profile) {
        const p = profile as Record<string, unknown>;
        token.adminEmail = typeof p.email === "string" ? p.email.trim().toLowerCase() : undefined;
        token.emailVerified = p.email_verified === true;
      }
      return token;
    },
    async session({ session, token }) {
      session.admin = { email: token.adminEmail ?? null, verified: token.emailVerified === true };
      return session;
    },
  },
  // The console's auth-events log records its admins' sign-ins and sign-outs only, not every site visitor's.
  events: {
    async signIn({ profile }) {
      const p = (profile ?? {}) as Record<string, unknown>;
      const email = typeof p.email === "string" ? p.email.trim().toLowerCase() : null;
      if (allowedAdmin(email, p.email_verified === true, process.env.ADMIN_EMAILS)) await auditEvent("login", email);
    },
    async signOut({ token }) {
      const email = (token?.adminEmail as string | undefined) ?? null;
      if (allowedAdmin(email, token?.emailVerified === true, process.env.ADMIN_EMAILS)) await auditEvent("logout", email);
    },
  },
};

export type AdminAccess =
  | { allowed: true; email: string; name: string | null; bypass: boolean }
  | { allowed: false; signedIn: boolean };

export async function adminAccess(): Promise<AdminAccess> {
  if (adminBypass(process.env)) {
    const email = (process.env.ADMIN_DEV_EMAIL || "").trim().toLowerCase();
    return { allowed: true, email, name: "Local development", bypass: true };
  }
  const session = await getServerSession(authOptions);
  const admin = session?.admin;
  if (admin?.email && allowedAdmin(admin.email, admin.verified, process.env.ADMIN_EMAILS)) {
    return { allowed: true, email: admin.email, name: session?.user?.name ?? null, bypass: false };
  }
  return { allowed: false, signedIn: !!session };
}

export type UserAccess =
  | { signedIn: true; email: string; name: string | null; bypass: boolean }
  | { signedIn: false };

/**
 * The signed-in person for the site's own pages (account, organizations, CLI sign-in approval): any verified Google
 * account, checked on every request. Under ADMIN_DEV_BYPASS in `next dev` (never on Vercel or in a build) it is
 * ADMIN_DEV_EMAIL, as for the console.
 */
export async function userAccess(): Promise<UserAccess> {
  if (adminBypass(process.env)) {
    const email = (process.env.ADMIN_DEV_EMAIL || "").trim().toLowerCase();
    return email ? { signedIn: true, email, name: "Local development", bypass: true } : { signedIn: false };
  }
  const session = await getServerSession(authOptions);
  const user = session?.admin;
  if (user?.email && allowedUser(user.email, user.verified)) {
    return { signedIn: true, email: user.email, name: session?.user?.name ?? null, bypass: false };
  }
  return { signedIn: false };
}

// The session's verified identity is stored as `admin` for compatibility with sessions issued before the site had
// user pages; it says who signed in, not that they are an admin (adminAccess decides that).
declare module "next-auth" {
  interface Session { admin?: { email: string | null; verified: boolean } }
}
declare module "next-auth/jwt" {
  interface JWT { adminEmail?: string; emailVerified?: boolean }
}
