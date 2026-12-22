"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import CopyButton from "@/components/copy-button";
import { Callout } from "@/components/ui";

export type TallyPushInfo = {
  /** When the key was made, or null when receiving is switched off. */
  createdLabel: string | null;
  companies: { name: string; asOn: string; received: string; stale: boolean }[];
  problem: { when: string; message: string } | null;
};

/**
 * For a Tally on a hosting company's computer, which this site can't call: Tally sends its figures here instead.
 * This makes the key for that, wrapped in the add-on's settings file, and shows what has arrived.
 */
export default function TallyPushForm({ info, canSave, demo, insecure }: { info: TallyPushInfo; canSave: boolean; demo: boolean; insecure: boolean }) {
  const router = useRouter();
  const [settings, setSettings] = useState<string | null>(null); // the file, while it is on screen
  const [working, setWorking] = useState(false);
  const [confirm, setConfirm] = useState<"new" | "remove" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function call(method: "POST" | "DELETE") {
    setWorking(true);
    setError(null);
    try {
      const res = await fetch("/api/setup/tally-push", { method, headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = (await res.json().catch(() => ({}))) as { settings?: string; message?: string };
      if (!res.ok) setError(data.message ?? "Please try again.");
      else {
        setSettings(data.settings ?? null);
        router.refresh();
      }
    } catch {
      setError("Couldn't reach the site. Check your internet connection and try again.");
    }
    setWorking(false);
    setConfirm(null);
  }

  function download() {
    const url = URL.createObjectURL(new Blob([settings ?? ""], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "DesgroSettings.tdl";
    a.click();
    URL.revokeObjectURL(url);
  }

  const on = info.createdLabel !== null;
  const disabled = working || demo || !canSave;

  return (
    <div>
      {settings ? (
        <div className="keyfresh">
          <Callout tone="ok" title="Your settings file is ready">
            Save it now. It holds a key, so treat it like a password. <strong>It can&apos;t be shown again.</strong> If you lose it, make a new one.
          </Callout>
          {insecure && (
            <Callout tone="warn" title="This is a test address">
              This site isn&apos;t on https, so this file is only good for trying things on this computer. Make the real one on the live site.
            </Callout>
          )}
          <div className="btn-row">
            <button type="button" className="btn btn-primary" onClick={download}>
              Download DesgroSettings.tdl
            </button>
            <CopyButton text={settings} />
            <button type="button" className="btn btn-ghost" onClick={() => setSettings(null)}>
              I&apos;ve saved it
            </button>
          </div>
        </div>
      ) : !on ? (
        <div className="btn-row" style={{ marginTop: 14 }}>
          <button type="button" className="btn btn-secondary" onClick={() => call("POST")} disabled={disabled}>
            {working ? "Making the file…" : "Make the settings file"}
          </button>
        </div>
      ) : (
        <>
          {info.companies.length === 0 ? (
            <p className="muted">Ready since {info.createdLabel}. Nothing has arrived from Tally yet.</p>
          ) : (
            <table className="sample">
              <tbody>
                {info.companies.map((c) => (
                  <tr key={c.name}>
                    <td>{c.name}</td>
                    <td>
                      {c.stale ? "Out of date: last" : "Last"} received {c.received}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {info.problem && (
            <Callout tone="warn" title={`A delivery was turned away, ${info.problem.when}`}>
              {info.problem.message}
            </Callout>
          )}
          {confirm === null ? (
            <div className="btn-row">
              <button type="button" className="btn btn-secondary" onClick={() => setConfirm("new")} disabled={disabled}>
                Make a new settings file
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setConfirm("remove")} disabled={disabled}>
                Stop receiving
              </button>
            </div>
          ) : (
            <>
              <p className="muted small">
                {confirm === "new"
                  ? "The key in the current file stops working straight away. Tally can't send again until the add-on is rebuilt with the new file and loaded again."
                  : "The key stops working and the figures Tally sent are deleted from this site. Nothing in Tally is touched."}
              </p>
              <div className="btn-row" style={{ marginTop: 8 }}>
                <button
                  type="button"
                  className={confirm === "new" ? "btn btn-primary" : "btn btn-danger"}
                  onClick={() => call(confirm === "new" ? "POST" : "DELETE")}
                  disabled={working}
                >
                  {working ? "Working…" : confirm === "new" ? "Yes, make a new file" : "Yes, stop and delete"}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setConfirm(null)} disabled={working}>
                  Keep it as it is
                </button>
              </div>
            </>
          )}
        </>
      )}
      {error && (
        <div style={{ marginTop: 12 }}>
          <Callout tone="warn" title="That didn't work">
            {error}
          </Callout>
        </div>
      )}
    </div>
  );
}
