"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { Reminder } from "@/lib/reminders";

/**
 * Pop-up alerts shortly before a meeting, using the browser's own notifications.
 * They work while a DesGro tab is open in this browser (it can be in the background), and nowhere else:
 * a web page can't wake itself up once every tab is closed. Nothing is sent to any other service.
 *
 * Two pieces share one stored choice:
 *   <MeetingAlerts />  (in the page frame) asks the server once a minute and shows the pop-ups
 *   <AlertsToggle />   (on the dashboard) is where you turn them on or off
 */

const PREF_KEY = "dg_meeting_alerts"; // only ever "off"; "on" is simply "allowed and not switched off"
const SEEN_KEY = "dg_alerts_seen"; // { reminderId: when we showed it }, so a pop-up never repeats
const CHANGED = "dg-alerts-changed";
const POLL_MS = 60_000;
const SEEN_FOR_MS = 24 * 60 * 60 * 1000;

export type AlertMode = "unsupported" | "blocked" | "ask" | "off" | "on";

function readMode(): AlertMode {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  if (Notification.permission === "default") return "ask";
  try {
    return localStorage.getItem(PREF_KEY) === "off" ? "off" : "on";
  } catch {
    return "on";
  }
}

/** Whether the owner allowed pop-ups and hasn't switched them off. */
export const alertsAreOn = () => readMode() === "on";

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange); // another tab changed it
  window.addEventListener(CHANGED, onChange); // this tab changed it
  window.addEventListener("focus", onChange); // permission may have been changed in browser settings
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener("focus", onChange);
  };
}

function useAlertMode(): AlertMode {
  return useSyncExternalStore(subscribe, readMode, () => "unsupported");
}

const changed = () => window.dispatchEvent(new Event(CHANGED));

async function turnOn() {
  if (!("Notification" in window)) return;
  const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  try {
    localStorage.removeItem(PREF_KEY);
  } catch {
    /* private mode: the choice just won't be remembered */
  }
  changed();
  if (permission === "granted") {
    try {
      new Notification("Meeting alerts are on", { body: "You'll get a pop-up a few minutes before each meeting.", tag: "dg-alerts-on" });
    } catch {
      /* a confirmation is nice to have, not needed */
    }
  }
}

function turnOff() {
  try {
    localStorage.setItem(PREF_KEY, "off");
  } catch {
    /* ignore */
  }
  changed();
}

// ---------- showing a pop-up once ----------

function alreadyShown(id: string): boolean {
  try {
    const now = Date.now();
    const seen: Record<string, number> = JSON.parse(localStorage.getItem(SEEN_KEY) || "{}");
    for (const key of Object.keys(seen)) if (now - seen[key] > SEEN_FOR_MS) delete seen[key];
    const had = id in seen;
    if (!had) seen[id] = now;
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
    return had;
  } catch {
    return false;
  }
}

function announce(r: Reminder) {
  if (alreadyShown(r.id)) return;
  try {
    // `tag` makes two open tabs share one pop-up instead of showing it twice.
    const n = new Notification(r.headline, { body: r.detail, tag: r.id });
    n.onclick = () => {
      window.focus();
      if (r.href && /^https:\/\//i.test(r.href)) window.open(r.href, "_blank", "noopener");
      n.close();
    };
  } catch {
    /* the browser refused (some only allow it from a service worker): nothing else to do */
  }
}

/** Sits in the page frame and does the once-a-minute check while alerts are on. Draws nothing. */
export function MeetingAlerts() {
  const mode = useAlertMode();

  useEffect(() => {
    if (mode !== "on") return;
    const controller = new AbortController();

    async function check() {
      try {
        const res = await fetch("/api/reminders/meetings", { cache: "no-store", signal: controller.signal });
        if (!res.ok) return;
        const data = (await res.json()) as { reminders?: Reminder[] };
        for (const r of data.reminders ?? []) announce(r);
      } catch {
        /* offline, or signed out: try again next minute */
      }
    }

    void check();
    const timer = setInterval(check, POLL_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [mode]);

  return null;
}

/** The on/off control. Draws nothing in browsers that can't show notifications. */
export function AlertsToggle() {
  const mode = useAlertMode();
  const [working, setWorking] = useState(false);

  if (mode === "unsupported") return null;

  async function enable() {
    setWorking(true);
    try {
      await turnOn();
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="alerts-foot">
      {mode === "ask" && (
        <>
          <span className="muted small">Want a pop-up a few minutes before each meeting?</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={enable} disabled={working}>
            Turn on alerts
          </button>
        </>
      )}
      {mode === "on" && (
        <>
          <span className="muted small">Meeting alerts are on, while a DesGro tab is open in this browser.</span>
          <button type="button" className="linkbtn" onClick={turnOff}>
            Turn off
          </button>
        </>
      )}
      {mode === "off" && (
        <>
          <span className="muted small">Meeting alerts are off.</span>
          <button type="button" className="linkbtn" onClick={enable} disabled={working}>
            Turn on
          </button>
        </>
      )}
      {mode === "blocked" && (
        <span className="muted small">
          This browser is blocking pop-ups from this site. Allow notifications in the site settings to use meeting alerts.
        </span>
      )}
    </div>
  );
}
