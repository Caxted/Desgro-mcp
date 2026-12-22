import type { ReactNode } from "react";
import { AppFrame } from "@/components/app-frame";
import { getSession } from "@/lib/auth";
import { getServiceKey } from "@/lib/settings";

/**
 * Shared by Today, Assistant, Setup and the approval page. The frame is drawn here once, so it doesn't
 * flicker or reload when you move between them. Each page still checks the sign-in itself (and sends you to
 * /login if needed); this only reads the name to show it.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await getSession();
  // With a Sarvam key: the language picker at the top. Only for a signed-in owner.
  const voice = session ? Boolean(await getServiceKey("sarvam").catch(() => null)) : false;
  return (
    <AppFrame name={session?.name ?? ""} voice={voice}>
      {children}
    </AppFrame>
  );
}
