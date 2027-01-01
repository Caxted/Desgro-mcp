import { Suspense, type ReactNode } from "react";
import {
  AlertsHost,
  BrandFallback,
  BrandLink,
  DemoBanner,
  SideNav,
  SideNavFallback,
  TabBar,
  TabBarFallback,
  UserMenu,
} from "@/components/app-nav";
import { Icon } from "@/components/icons";
import { LanguageSwitcher, PageTranslator } from "@/components/language";
import { ThemeToggle } from "@/components/theme";
import { VoiceToggle } from "@/components/voice-choice";
import { initials } from "@/lib/format";

/**
 * The frame around every signed-in page. It lives in a layout, so it stays put while the page inside it changes:
 * switching tabs feels like moving around an app, not loading a new site.
 *
 *   wide screens   a sidebar on the left (logo, three places, who you are), the page on the right
 *   phones         a slim top bar (logo, account), the page, and a tab bar fixed to the bottom
 */
export function AppFrame({ name, voice, children }: { name: string; voice: boolean; children: ReactNode }) {
  return (
    <div className="app">
      <a className="skip" href="#main">
        Skip to the page
      </a>

      <aside className="sidebar">
        <div className="sidebar-top">
          <Suspense fallback={<BrandFallback />}>
            <BrandLink />
          </Suspense>
        </div>
        <Suspense fallback={<SideNavFallback />}>
          <SideNav />
        </Suspense>
        <div className="sidebar-foot">
          <div className="usercard">
            <span className="avatar" aria-hidden="true" translate="no">
              {initials(name)}
            </span>
            <div className="usercard-text">
              <p className="usercard-name clamp1" translate="no">{name || "Signed in"}</p>
              <p className="usercard-sub">Signed in with Google</p>
            </div>
          </div>
          {voice && <VoiceToggle className="side-link side-out" />}
          <ThemeToggle className="side-link side-out" />
          <form action="/api/auth/logout" method="post">
            <button className="side-link side-out" type="submit">
              <Icon name="logout" size={19} />
              <span>Sign out</span>
            </button>
          </form>
        </div>
      </aside>

      <header className="appbar">
        <Suspense fallback={<BrandFallback compact />}>
          <BrandLink compact />
        </Suspense>
        <div className="appbar-end">
          {voice && <LanguageSwitcher />}
          <UserMenu name={name} voice={voice} />
        </div>
      </header>

      <main className="app-main" id="main">
        {voice && (
          <div className="langbar">
            <LanguageSwitcher />
          </div>
        )}
        <Suspense fallback={null}>
          <DemoBanner />
        </Suspense>
        {children}
      </main>

      <Suspense fallback={<TabBarFallback />}>
        <TabBar />
      </Suspense>

      <Suspense fallback={null}>
        <AlertsHost />
      </Suspense>

      {voice && <PageTranslator />}
    </div>
  );
}
