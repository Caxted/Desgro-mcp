import Link from "next/link";
import type { ReactNode } from "react";
import { MeetingAlerts } from "@/components/meeting-alerts";
import { initials } from "@/lib/format";

/**
 * The frame around every signed-in page: logo, three links, who you are, sign out.
 * `demo` keeps the sample-data preview going when you click around.
 */
export function Shell({
  name,
  active,
  demo = false,
  children,
}: {
  name: string;
  active?: "today" | "chat" | "setup";
  demo?: boolean;
  children: ReactNode;
}) {
  const q = demo ? "?demo=1" : "";
  return (
    <div className="shell">
      <header className="topbar">
        <Link href={`/${q}`} className="brand" aria-label="DesGro Daily, home">
          <span className="brand-dot" aria-hidden="true" />
          <span>
            DesGro <span className="brand-sub">Daily</span>
          </span>
        </Link>
        <nav className="nav" aria-label="Main">
          <Link href={`/${q}`} aria-current={active === "today" ? "page" : undefined}>
            Today
          </Link>
          {!demo && (
            <Link href="/chat" aria-current={active === "chat" ? "page" : undefined}>
              Assistant
            </Link>
          )}
          <Link href={`/setup${q}`} aria-current={active === "setup" ? "page" : undefined}>
            Setup
          </Link>
        </nav>
        <div className="me">
          <span className="who small muted">{name}</span>
          <span className="avatar" aria-hidden="true">
            {initials(name)}
          </span>
          <form action="/api/auth/logout" method="post">
            <button className="linkbtn" type="submit">
              Sign out
            </button>
          </form>
        </div>
      </header>

      {demo && (
        <div className="demo-banner" role="status">
          You&apos;re looking at sample data, not your real day.{" "}
          <Link className="link" href="/">
            Show my real data
          </Link>
        </div>
      )}

      {children}

      {/* Pop-ups before meetings, if you turned them on. Not in sample mode: that data isn't yours. */}
      {!demo && <MeetingAlerts />}
    </div>
  );
}
