import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SignInButton } from "@/app/admin/signin/sign-in-button";
import { Logo } from "@/components/public/logo";
import { safeReturn } from "@/lib/admin/policy";
import { userAccess } from "@/lib/auth";

export const metadata: Metadata = { title: "Sign in" };

const MESSAGES: Record<string, string> = {
  AccessDenied: "Google did not confirm this account's email address, so it cannot sign in.",
  OAuthCallback: "Google sign-in did not complete. Try again.",
  OAuthSignin: "Could not start Google sign-in. Try again.",
  Callback: "Google sign-in did not complete. Try again.",
  Configuration: "Sign-in is not configured on this deployment.",
};

/** Google sign-in for anyone (NextAuth pages.signIn and pages.error point here). */
export default async function SignInPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string; callbackUrl?: string }> }) {
  const { error, next: wanted, callbackUrl } = await searchParams;
  // NextAuth sends callbackUrl as an absolute URL on this site; only its path is used, and only a safe one.
  let fromCallback: string | undefined;
  if (callbackUrl) { try { const u = new URL(callbackUrl, "http://x"); fromCallback = `${u.pathname}${u.search}`; } catch { /* ignored */ } }
  const next = safeReturn(wanted ?? fromCallback);
  const access = await userAccess();
  if (access.signedIn && !error) redirect(next);
  const configured = Boolean(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET);
  const message = error ? MESSAGES[error] ?? "Sign-in did not complete. Try again." : null;
  const forDevice = next.startsWith("/device");

  return (
    <div className="grid place-items-center py-6 sm:py-14">
      <div className="w-full max-w-sm rounded-2xl border border-border/60 bg-card p-7 shadow-sm">
        <Logo className="size-10" />
        <h1 className="mt-4 text-[22px] font-semibold tracking-tight">Sign in to OpenDORE</h1>
        <p className="mt-1.5 text-sm leading-6 text-muted-foreground">
          {forDevice ? "Sign in to approve the CLI sign-in you started in your terminal." : "See your collections and organizations, and approve CLI sign-ins. Any Google account works."}
        </p>
        {message && <p role="alert" className="mt-4 rounded-md border border-destructive/25 bg-destructive/5 px-3 py-2 text-sm text-destructive">{message}</p>}
        <div className="mt-6">
          {configured ? <SignInButton next={next} /> : <p className="text-sm text-muted-foreground">Google sign-in is not configured on this deployment.</p>}
        </div>
        <p className="mt-5 text-xs leading-5 text-muted-foreground">
          Signing in creates your personal organization. Publishing happens from the <code className="font-mono">odore</code> CLI: <Link href="/docs/cli" className="underline underline-offset-4 hover:text-foreground">how it works</Link>.
        </p>
      </div>
    </div>
  );
}
