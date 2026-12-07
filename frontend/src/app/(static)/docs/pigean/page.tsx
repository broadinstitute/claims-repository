import { redirect } from "next/navigation";

// The PIGEAN guide used to be /docs; it is now the pigean collection's own docs page.
export const dynamic = "force-dynamic";

export default function PigeanGuideMoved() {
  redirect("/collections/pigean/docs/guide");
}
