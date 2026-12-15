import type { ReactNode } from "react";
import { AppFrame } from "@/components/app-frame";
import { getSession } from "@/lib/auth";

/**
 * Shared by Today, Assistant, Setup and the approval page. The frame is drawn here once, so it doesn't
 * flicker or reload when you move between them. Each page still checks the sign-in itself (and sends you to
 * /login if needed); this only reads the name to show it.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await getSession();
  return <AppFrame name={session?.name ?? ""}>{children}</AppFrame>;
}
