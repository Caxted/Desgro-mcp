"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { alertsAreOn } from "@/components/meeting-alerts";
import { newMailLine } from "@/lib/chat/voice-mail";
import { announceMail } from "./chat-store";
import { speakerStore } from "./speaker";

/**
 * Says when new email arrives, while the app is open in a browser tab. Nila asks "Shall I read it?" in the chat;
 * on any other page a small notice points there. Like the meeting alerts, it can't reach a closed browser.
 */

const POLL_MS = 60_000;
const OVERLAP_MS = 10 * 60_000; // Gmail can list a message a little after the time it is stamped with
const KEY = "dg_mail_seen"; // { from: when this browser first asked, asked: last time, ids: already announced }
type Seen = { from: number; asked: number; ids: string[] };

function readSeen(): Seen | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as Seen | null;
    return s && s.from > 0 && s.asked > 0 && Array.isArray(s.ids) ? s : null;
  } catch {
    return null;
  }
}

export function MailAlerts() {
  const onChat = usePathname().startsWith("/chat");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let memory: Seen | null = null; // for browsers that don't allow storage

    async function check() {
      const seen = readSeen() ?? memory;
      const since = seen ? Math.max(seen.from, seen.asked - OVERLAP_MS) : 0;
      try {
        const res = await fetch(`/api/reminders/mail?since=${since}`, { cache: "no-store", signal: controller.signal });
        if (!res.ok) return;
        const data = (await res.json()) as { ok: boolean; now: number; mail: { id: string; from: string }[] };
        if (!data.ok) return;
        // Read again: another tab may have announced it while this one was asking.
        const known = new Set((readSeen() ?? seen)?.ids);
        const fresh = data.mail.filter((m) => !known.has(m.id));
        if (fresh.length) {
          if (speakerStore.get().speaking || !announceMail(fresh)) return; // mid-conversation: it comes up again next minute
          const line = newMailLine(fresh.map((m) => m.from), "en-IN");
          if (!window.location.pathname.startsWith("/chat")) setNotice(line);
          if (document.hidden && alertsAreOn()) {
            try {
              new Notification("New email", { body: line, tag: `dg-mail-${fresh[0].id}` });
            } catch {
              /* some browsers refuse: the notice on the page is still there */
            }
          }
        }
        memory = { from: seen?.from ?? data.now, asked: data.now, ids: [...known, ...fresh.map((m) => m.id)].slice(-100) };
        localStorage.setItem(KEY, JSON.stringify(memory));
      } catch {
        /* offline, or storage is blocked: try again next minute */
      }
    }

    void check();
    const timer = setInterval(check, POLL_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, []);

  if (!notice || onChat) return null;
  return (
    <div className="mail-notice" role="status">
      <p>{notice}</p>
      <div className="btn-row">
        <Link className="btn btn-primary btn-sm" href="/chat" onClick={() => setNotice("")}>
          Open Nila
        </Link>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNotice("")}>
          Later
        </button>
      </div>
    </div>
  );
}
