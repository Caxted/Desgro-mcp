"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BrandMark } from "@/components/brand-mark";
import { Icon, type IconName } from "@/components/icons";
import { ThemeToggle } from "@/components/theme";
import { VoiceToggle } from "@/components/voice-choice";
import { MailAlerts } from "@/app/(app)/chat/mail-alerts";
import { MeetingAlerts } from "@/components/meeting-alerts";
import { initials } from "@/lib/format";

/**
 * The parts of the page frame that need to know which page you are on (and whether you are looking at the
 * sample-data preview, ?demo=1). Everything else about the frame is plain server markup in app-frame.tsx.
 *
 * The same three places are drawn twice: as a sidebar on wide screens and as a tab bar on phones. Only one
 * is visible at a time (CSS), so a screen reader hears each link once.
 */

type Item = { href: string; label: string; icon: IconName; match: (path: string) => boolean; hideInDemo?: boolean; isName?: boolean };

const ITEMS: Item[] = [
  { href: "/", label: "Today", icon: "home", match: (p) => p === "/" },
  { href: "/accounts", label: "Accounts", icon: "rupee", match: (p) => p.startsWith("/accounts") },
  { href: "/chat", label: "Nila", isName: true, icon: "sparkle", match: (p) => p.startsWith("/chat"), hideInDemo: true },
  { href: "/setup", label: "Setup", icon: "sliders", match: (p) => p.startsWith("/setup") },
];

function useDemo(): boolean {
  return useSearchParams().get("demo") === "1";
}

function hrefFor(item: Item, demo: boolean): string {
  return demo ? `${item.href}${item.href.includes("?") ? "&" : "?"}demo=1` : item.href;
}

function Links({ variant, demo }: { variant: "side" | "tab"; demo: boolean }) {
  const path = usePathname();
  return (
    <nav className={variant === "side" ? "side-nav" : "tabbar"} aria-label={variant === "side" ? "Main" : "Main (tabs)"}>
      {ITEMS.filter((i) => !(demo && i.hideInDemo)).map((i) => {
        const here = i.match(path);
        return variant === "side" ? (
          <Link key={i.href} href={hrefFor(i, demo)} className="side-link" aria-current={here ? "page" : undefined}>
            <Icon name={i.icon} size={19} />
            <span translate={i.isName ? "no" : undefined}>{i.label}</span>
          </Link>
        ) : (
          <Link key={i.href} href={hrefFor(i, demo)} className="tab" aria-current={here ? "page" : undefined}>
            <span className="tab-icon">
              <Icon name={i.icon} size={22} />
            </span>
            <span className="tab-label" translate={i.isName ? "no" : undefined}>{i.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

function SideLinksLive() {
  return <Links variant="side" demo={useDemo()} />;
}
function TabLinksLive() {
  return <Links variant="tab" demo={useDemo()} />;
}

// These read the address bar, so each must sit inside a <Suspense>; the parent supplies the fallback.
export const SideNav = SideLinksLive;
export const TabBar = TabLinksLive;
export const SideNavFallback = () => <Links variant="side" demo={false} />;
export const TabBarFallback = () => <Links variant="tab" demo={false} />;

// ---------- brand ----------

export function BrandLink({ compact = false }: { compact?: boolean }) {
  const demo = useDemo();
  return (
    <Link href={demo ? "/?demo=1" : "/"} className={compact ? "brand brand-compact" : "brand"} aria-label="DesGro Daily, home" translate="no">
      <BrandMark />
      <span>
        DesGro <span className="brand-sub">Daily</span>
      </span>
    </Link>
  );
}

export function BrandFallback({ compact = false }: { compact?: boolean }) {
  return (
    <Link href="/" className={compact ? "brand brand-compact" : "brand"} aria-label="DesGro Daily, home" translate="no">
      <BrandMark />
      <span>
        DesGro <span className="brand-sub">Daily</span>
      </span>
    </Link>
  );
}

// ---------- sample-data notice, and pop-ups ----------

export function DemoBanner() {
  if (!useDemo()) return null;
  return (
    <div className="demo-banner" role="status">
      You&apos;re looking at sample data, not your real day.{" "}
      <Link className="link" href="/">
        Show my real data
      </Link>
    </div>
  );
}

/** Pop-ups before meetings and word of new email. Not in sample mode: that data isn't yours. */
export function AlertsHost() {
  return useDemo() ? null : (
    <>
      <MeetingAlerts />
      <MailAlerts />
    </>
  );
}

// ---------- the little account menu on phones ----------

export function UserMenu({ name, voice = false }: { name: string; voice?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="usermenu" ref={box}>
      <button
        type="button"
        className="avatar avatar-btn"
        translate="no"
        aria-label={name ? `Account menu for ${name}` : "Account menu"}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((o) => !o)}
      >
        {initials(name)}
      </button>
      {open && (
        <div className="menu" role="group" aria-label="Account">
          <p className="menu-name">{name || "Signed in"}</p>
          {voice && <VoiceToggle className="menu-item" />}
          <ThemeToggle className="menu-item" />
          <form action="/api/auth/logout" method="post">
            <button className="menu-item" type="submit">
              <Icon name="logout" size={18} />
              Sign out
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
