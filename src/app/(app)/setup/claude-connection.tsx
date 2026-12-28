"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import CopyButton from "@/components/copy-button";
import { Callout } from "@/components/ui";

/** How to add this site inside Claude, and the button that cuts Claude off. */
export default function ClaudeConnection({ url, since, until, canSave, demo }: { url: string; since: string | null; until: string | null; canSave: boolean; demo: boolean }) {
  const router = useRouter();
  const [confirm, setConfirm] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function disconnect() {
    setWorking(true);
    setError(null);
    const res = await fetch("/api/setup/claude", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => null);
    setWorking(false);
    setConfirm(false);
    if (res?.ok) router.refresh();
    else setError("Claude couldn't be disconnected just now. Please try again in a minute.");
  }

  return (
    <div>
      {since ? (
        <>
          <p className="muted">
            Connected on {since}. It ends by itself on {until}; then connect again in Claude.
          </p>
          <div className="btn-row">
            {confirm ? (
              <>
                <button type="button" className="btn btn-danger" onClick={disconnect} disabled={working}>
                  {working ? "Disconnecting…" : "Yes, disconnect Claude"}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setConfirm(false)} disabled={working}>
                  Keep it
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-secondary" onClick={() => setConfirm(true)} disabled={demo}>
                Disconnect Claude
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="keyfresh-label">1. Copy this address</p>
          <div className="code">
            <code>{url}</code>
            <CopyButton text={url} />
          </div>
          <p className="muted">
            2. In Claude, open <strong>Customize &gt; Connectors</strong>, press <strong>Add</strong>, then <strong>Add custom connector</strong>.
            Paste the address and press Connect.
          </p>
          <p className="muted">3. This site opens and asks you. Press Allow reading.</p>
          {!canSave && !demo && <p className="muted small">This site can&apos;t keep a connection yet. See the note at the top of this page.</p>}
        </>
      )}
      {error && (
        <Callout tone="warn" title="That didn't work">
          {error}
        </Callout>
      )}
    </div>
  );
}
