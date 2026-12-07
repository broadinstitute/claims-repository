import { Callout } from "@/components/admin/shared";
import { ApiError } from "@/lib/public/api";

/** Runs a read and returns its value, or the error to show in its place. */
export async function attempt<T>(read: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try { return { ok: true, value: await read() }; } catch (error) {
    if (error instanceof ApiError) return { ok: false, error: error.message };
    console.error("OpenDORE public read failed", error);
    return { ok: false, error: "The registry API returned something this page could not read." };
  }
}

export function Problem({ children }: { children: React.ReactNode }) {
  return <Callout tone="bad" role="alert">Could not load this from the registry. {children}</Callout>;
}
