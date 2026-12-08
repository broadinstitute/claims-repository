import type { Metadata } from "next";
import { PublicShell } from "@/components/public/shell";
import { userAccess } from "@/lib/auth";

// Every page here reads the registry API (or the signed-in person's account) when it is requested, never at build
// time (the build machine need not reach the API, and the registry changes with every deposit). The docs and About
// pages live in the (static) group instead, built ahead of time.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  description: "OpenDORE, the Open Digital Object Registry and Exchange: content-addressed DAPPER objects (scientific accounts, claims, propositions, evidence, files, activities) organised into collections.",
};

export default async function PublicLayout({ children }: { children: React.ReactNode }) {
  const access = await userAccess();
  const user = access.signedIn ? { signedIn: true as const, email: access.email, name: access.name, bypass: access.bypass } : { signedIn: false as const };
  return <PublicShell user={user}>{children}</PublicShell>;
}
