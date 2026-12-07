import { Skeleton } from "@/components/ui/skeleton";

/** Shown at once while a collection tab loads from the registry API. */
export default function LoadingCollection() {
  return (
    <div className="space-y-4" role="status" aria-live="polite">
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <span className="size-3.5 animate-spin rounded-full border-2 border-muted border-t-muted-foreground motion-reduce:animate-none" aria-hidden />
        Loading from the registry…
      </p>
      <Skeleton className="h-5 w-2/3" />
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}
