"use client";

import { useRef, useState } from "react";
import { Icon } from "@/components/icons";
import ReadAloud from "@/components/read-aloud";
import { Card, LinkButton, Pill } from "@/components/ui";
import type { Briefing } from "@/lib/analysis/briefing";
import { isStale, parseBriefing, whenLabel } from "@/lib/analysis/text";

const NAMES: Record<string, string> = { calendar: "calendar", email: "email", tracker: "tracker", meetings: "meetings", accounts: "accounts" };

/**
 * Today's "Daily briefing": nothing is read or paid for until the button is pressed. The last briefing is kept, so
 * reloading the page shows it again for free. It says what it used, what it couldn't read, and how many tokens it cost.
 */
export default function BriefingCard({
  initial,
  configured,
  demo,
  ai = { company: "Anthropic", product: "Claude" },
  voice = false,
}: {
  initial: Briefing | null;
  configured: boolean;
  demo: boolean;
  /** The AI service the owner chose. */
  ai?: { company: string; product: string };
  /** Whether "Read aloud" can be offered (there is a Sarvam key). */
  voice?: boolean;
}) {
  const written = useRef<HTMLDivElement>(null);
  const [briefing, setBriefing] = useState<Briefing | null>(initial);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function analyze() {
    if (working || demo) return;
    setWorking(true);
    setProblem(null);
    try {
      const res = await fetch("/api/analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = (await res.json().catch(() => ({}))) as { briefing?: Briefing; message?: string };
      if (res.ok && data.briefing) setBriefing(data.briefing);
      else setProblem(data.message ?? "That didn't work. Please try again in a minute.");
    } catch {
      setProblem("Couldn't reach this site. Check your internet connection and try again.");
    }
    setWorking(false);
  }

  const sections = briefing ? parseBriefing(briefing.text) : [];
  const used = briefing ? briefing.usage.input + briefing.usage.output : 0;
  const read = briefing?.sources.filter((s) => s.ok).map((s) => NAMES[s.name] ?? s.name) ?? [];
  const missed = briefing?.sources.filter((s) => !s.ok) ?? [];
  const stale = briefing && !demo ? isStale(briefing.at) : false;

  return (
    <Card
      id="briefing"
      title="Daily briefing"
      icon="sparkle"
      aside={
        briefing ? (
          <span>
            {demo ? "Sample" : whenLabel(briefing.at)}
            {stale && (
              <>
                {" "}
                <Pill tone="warn">Out of date</Pill>
              </>
            )}
          </span>
        ) : undefined
      }
    >
      {problem && (
        <p className="briefing-problem" role="alert">
          {problem}
        </p>
      )}

      {working ? (
        <p className="briefing-working" role="status">
          <span className="spinner" aria-hidden="true" />
          Reading your calendar, email, tracker and accounts, then writing. This takes about 20 seconds.
        </p>
      ) : briefing ? (
        <div className="briefing" ref={written}>
          {sections.map((s, i) => (
            <section key={`${s.title}-${i}`}>
              {s.title && <h3 className="briefing-head">{s.title}</h3>}
              <ul className="briefing-lines">
                {s.lines.map((l, j) => (
                  <li key={j} className={l.bullet ? undefined : "plain"}>
                    {l.text}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <p className="muted">
          {ai.product} reads your calendar, the emails waiting for a reply, your tracker, meetings and accounts <strong>once, when you press the button</strong>, and
          writes you a short briefing. Nothing is read in the background, so nothing is spent until you ask.
        </p>
      )}

      {!working && (
        <div className="briefing-foot">
          {voice && briefing && !demo && (
            <div className="msg-langs">
              <ReadAloud text={() => written.current?.innerText ?? briefing.text} />
            </div>
          )}
          {configured || demo ? (
            <div className="btn-row">
              <button type="button" className={briefing ? "btn btn-secondary" : "btn btn-primary"} onClick={analyze} disabled={demo}>
                <Icon name="sparkle" size={17} />
                {briefing ? "Analyze again" : "Analyze now"}
              </button>
            </div>
          ) : (
            <div className="btn-row">
              <LinkButton href="/setup#assistant">Add your {ai.company} key to switch this on</LinkButton>
            </div>
          )}
          <p className="muted small">
            {demo
              ? "A sample. With your own accounts connected, Analyze reads them once per press."
              : briefing
                ? `Used about ${used.toLocaleString("en-IN")} tokens on your ${ai.company} account. Read: ${read.join(", ") || "nothing"}.${
                    missed.length > 0 ? ` Couldn't read: ${missed.map((m) => `${NAMES[m.name] ?? m.name} (${m.detail ?? "not available"})`).join("; ")}.` : ""
                  }`
                : `Costs a few thousand tokens each press, billed to your ${ai.company} account. Pressing again within a minute just shows the saved one.`}
          </p>
        </div>
      )}
    </Card>
  );
}
