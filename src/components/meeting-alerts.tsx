"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Icon } from "@/components/icons";
import type { Reminder } from "@/lib/reminders";

/**
 * Notices before a meeting, at a reminder's time, and about tasks and follow-ups that are due. Two ways, and the
 * owner sees one switch:
 *   - real notifications, also when the app is closed (lib/push.ts), where the site is set up for them;
 *   - otherwise, while the app is open in a tab: a card at the top of the page, which every device shows, and once
 *     switched on, pop-ups too (which computers show but Android phones don't).
 *
 *   <MeetingAlerts />  (in the page frame) does the open-tab check, and leaves it to the server when that is on
 *   <AlertsToggle />   (on Today and in the chat) is where you turn them on or off
 */

const PREF_KEY = "dg_meeting_alerts"; // only ever "off"; "on" is simply "allowed and not switched off"
const SEEN_KEY = "dg_alerts_seen"; // { reminderId: when we showed it }, so a pop-up never repeats
const CARDS_KEY = "dg_cards_seen"; // the same for the cards on the page
const CHANGED = "dg-alerts-changed";
const POLL_MS = 60_000;
/** The tracker is looked at every fifth time: what is due changes far less often than the clock. */
const DUE_EVERY = 5;
const CARD_FOR_MS = 15 * 60_000;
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

// ---------- notifications that also arrive when the app is closed ----------

/** What the server says. `null` until it has answered. */
type Server = { ready: boolean; key?: string };
const canPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!canPush()) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

const tell = (method: "POST" | "DELETE", subscription: PushSubscription) =>
  fetch("/api/push", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(subscription) });

function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const raw = atob(key.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Returns what went wrong, in words for the owner, or null. */
async function turnOnPush(key: string): Promise<string | null> {
  if ((await Notification.requestPermission()) !== "granted") return null; // the switch then shows "blocked"
  let subscription: PushSubscription | null = null;
  try {
    await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
    const registration = await navigator.serviceWorker.ready;
    await (await registration.pushManager.getSubscription())?.unsubscribe(); // it may belong to an older key
    subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) });
    const res = await tell("POST", subscription);
    if (res.ok) return null;
    await subscription.unsubscribe();
    const { message } = (await res.json().catch(() => ({}))) as { message?: string };
    return message ?? "Couldn't turn notifications on just now. Try again in a minute.";
  } catch {
    await subscription?.unsubscribe().catch(() => {});
    return "This browser couldn't turn notifications on. Check your connection and try again.";
  }
}

async function turnOffPush() {
  const subscription = await currentSubscription();
  if (!subscription) return;
  await tell("DELETE", subscription).catch(() => {});
  await subscription.unsubscribe();
}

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
      new Notification("Alerts are on", { body: "You'll get a pop-up for meetings and reminders.", tag: "dg-alerts-on" });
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

// ---------- showing each thing once ----------

function alreadyShown(id: string, store: string): boolean {
  try {
    const now = Date.now();
    const seen: Record<string, number> = JSON.parse(localStorage.getItem(store) || "{}");
    for (const key of Object.keys(seen)) if (now - seen[key] > SEEN_FOR_MS) delete seen[key];
    const had = id in seen;
    if (!had) seen[id] = now;
    localStorage.setItem(store, JSON.stringify(seen));
    return had;
  } catch {
    return false;
  }
}

const safeLink = (href?: string) => (href && /^https:\/\//i.test(href) ? href : undefined);

function popUp(title: string, body: string, tag: string, href?: string) {
  try {
    // `tag` makes two open tabs share one pop-up instead of showing it twice.
    const n = new Notification(title, { body, tag });
    n.onclick = () => {
      window.focus();
      if (safeLink(href)) window.open(href, "_blank", "noopener");
      n.close();
    };
  } catch {
    /* the browser refused (some only allow it from a service worker): the card on the page is still there */
  }
}

/** Several things that are due make one notice, not one each. */
const dueTitle = (due: Reminder[]) => (due.length === 1 ? due[0].headline : `${due.length} things are due`);
const dueBody = (due: Reminder[]) =>
  due.length === 1
    ? due[0].detail
    : [...due.slice(0, 4).map((r) => r.headline), ...(due.length > 4 ? [`and ${due.length - 4} more`] : [])].join("\n");

type Note = { key: string; title: string; body: string; href?: string; action: string; until: number };

/** Sits in the page frame: checks once a minute and shows what has come up, unless alerts are switched off. */
export function MeetingAlerts() {
  const mode = useAlertMode();
  const [notes, setNotes] = useState<Note[]>([]);

  useEffect(() => {
    if (mode === "off") return;
    const controller = new AbortController();
    let turn = 0;

    async function check(withDue: boolean) {
      try {
        if (readMode() === "off") return;
        if (await currentSubscription()) return; // the server tells this device itself
        const res = await fetch(`/api/reminders/meetings${withDue ? "?due=1" : ""}`, { cache: "no-store", signal: controller.signal });
        if (!res.ok) return;
        const data = (await res.json()) as { reminders?: Reminder[]; due?: Reminder[] };

        const now = Date.now();
        const pops = alertsAreOn();
        // A card counts as shown only when somebody could have seen it.
        const inView = document.visibilityState === "visible";
        const fresh: Note[] = [];

        for (const r of data.reminders ?? []) {
          if (pops && !alreadyShown(r.id, SEEN_KEY)) popUp(r.headline, r.detail, r.id, r.href);
          if (inView && !alreadyShown(r.id, CARDS_KEY)) {
            const title = r.kind === "reminder" ? r.headline : `Starting soon: ${r.title}`;
            fresh.push({ key: r.id, title, body: r.detail, href: safeLink(r.href), action: r.actionLabel ?? "Open", until: now + CARD_FOR_MS });
          }
        }

        const due = data.due ?? [];
        const toPop = pops ? due.filter((r) => !alreadyShown(r.id, SEEN_KEY)) : [];
        if (toPop.length) popUp(dueTitle(toPop), dueBody(toPop), "dg-due");
        const toShow = inView ? due.filter((r) => !alreadyShown(r.id, CARDS_KEY)) : [];
        if (toShow.length) {
          fresh.push({ key: toShow.map((r) => r.id).join("|"), title: dueTitle(toShow), body: dueBody(toShow), href: "/", action: "Open Today", until: now + CARD_FOR_MS });
        }

        setNotes((had) => {
          const kept = had.filter((n) => n.until > now);
          return fresh.length || kept.length !== had.length ? [...kept, ...fresh].slice(-4) : had;
        });
      } catch {
        /* offline, or signed out: try again next minute */
      }
    }

    const tick = () => void check(turn++ % DUE_EVERY === 0);
    const onView = () => {
      if (document.visibilityState === "visible") void check(true);
    };
    tick();
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", onView);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onView);
    };
  }, [mode]);

  if (mode === "off") return null;
  const dismiss = (key: string) => setNotes((had) => had.filter((n) => n.key !== key));

  return (
    <div className="alert-stack" role="status">
      {notes.map((n) => (
        <div className="alert-card" key={n.key}>
          <p className="alert-card-title">
            <Icon name="bell" size={16} />
            <span>{n.title}</span>
          </p>
          <p className="alert-card-body">{n.body}</p>
          <div className="btn-row">
            {n.href === "/" ? (
              <Link className="btn btn-primary btn-sm" href="/" onClick={() => dismiss(n.key)}>
                {n.action}
              </Link>
            ) : (
              n.href && (
                <a className="btn btn-primary btn-sm" href={n.href} target="_blank" rel="noopener noreferrer" onClick={() => dismiss(n.key)}>
                  {n.action}
                </a>
              )
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => dismiss(n.key)}>
              Dismiss
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** The on/off control. `offerOnly`: shows only the offer to turn them on, for places that aren't about settings. */
export function AlertsToggle({ offerOnly = false }: { offerOnly?: boolean }) {
  const mode = useAlertMode();
  const [server, setServer] = useState<Server | null>(null);
  const [pushing, setPushing] = useState(false);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    let gone = false;
    void (async () => {
      const [answer, subscription] = await Promise.all([
        fetch("/api/push", { cache: "no-store" })
          .then((r) => (r.ok ? (r.json() as Promise<Server>) : { ready: false }))
          .catch(() => ({ ready: false })),
        currentSubscription().catch(() => null),
      ]);
      if (gone) return;
      setServer(answer);
      setPushing(Boolean(subscription));
    })();
    return () => {
      gone = true;
    };
  }, []);

  if (!server) return null;
  const push = server.ready && canPush();
  // An iPhone only allows notifications once the site is on its Home Screen.
  const iphone = /iPhone|iPad/.test(navigator.userAgent) && !canPush();
  const isOn = mode === "on" && (push ? pushing : true);
  // Phones refuse pop-ups from an open tab, so without the server there is nothing to turn on there.
  const phoneNeedsSetup = !server.ready && /Android|iPhone|iPad/.test(navigator.userAgent);
  if (phoneNeedsSetup) {
    return offerOnly ? null : (
      <div className="alerts-foot">
        <span className="muted small">
          Notifications on this phone need one more step. <Link className="link" href="/setup#notifications">See Setup</Link>
        </span>
      </div>
    );
  }
  if (mode === "unsupported" && !(server.ready && iphone)) return null;
  if (offerOnly && (isOn || mode === "blocked" || mode === "off" || !server.ready)) return null;

  async function enable() {
    setWorking(true);
    setProblem("");
    try {
      if (push && server?.key) {
        const wrong = await turnOnPush(server.key);
        if (wrong) setProblem(wrong);
        setPushing(Boolean(await currentSubscription()));
        try {
          localStorage.removeItem(PREF_KEY);
        } catch {
          /* private mode */
        }
        changed();
      } else await turnOn();
    } finally {
      setWorking(false);
    }
  }

  async function disable() {
    setWorking(true);
    try {
      await turnOffPush();
      setPushing(false);
      turnOff();
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className={offerOnly ? "alerts-offer" : "alerts-foot"}>
      {iphone ? (
        <span className="muted small">For notifications on an iPhone: press Share, then Add to Home Screen, and open DesGro Daily from there.</span>
      ) : mode === "blocked" ? (
        <span className="muted small">Notifications are blocked for this site. Allow them in the browser&apos;s site settings, then reload this page.</span>
      ) : isOn ? (
        <>
          <span className="muted small">
            {push ? "Notifications are on. You'll hear about meetings and reminders, even when the app is closed." : "Alerts for meetings and reminders are on, while a DesGro tab is open in this browser."}
          </span>
          <button type="button" className="linkbtn" onClick={() => void disable()} disabled={working}>
            Turn off
          </button>
        </>
      ) : (
        <>
          <span>{push ? "Get notifications for meetings and reminders, even when the app is closed." : "Get pop-ups for meetings and reminders while the app is open."}</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void enable()} disabled={working}>
            <Icon name="bell" size={16} />
            {working ? "Turning on…" : "Turn on"}
          </button>
        </>
      )}
      {problem && (
        <p className="msg-error" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
