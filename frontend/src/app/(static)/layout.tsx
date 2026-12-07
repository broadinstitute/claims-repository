import { PublicShell } from "@/components/public/shell";

// Pages built ahead of time (the general docs and About): the same frame as the rest of the site, with the header's
// user menu asking who is signed in from the browser (/api/me), so these pages stay static.
export default function StaticLayout({ children }: { children: React.ReactNode }) {
  return <PublicShell>{children}</PublicShell>;
}
