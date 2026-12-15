"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import CopyButton from "@/components/copy-button";
import { Callout } from "@/components/ui";

type Notice = { tone: "ok" | "warn"; title: string; text?: string };

/**
 * Makes the key that other AI apps (Claude Code and the like) use to reach this site. The key is shown here
 * once, with the command to paste, and is never shown again: the site only keeps a fingerprint of it.
 */
export default function McpKeyForm({
  source,
  createdLabel,
  canSave,
  demo,
  mcpUrl,
}: {
  /** "saved": made here. "env": set by whoever runs the site. null: no key yet. */
  source: "saved" | "env" | null;
  createdLabel: string | null;
  canSave: boolean;
  demo: boolean;
  mcpUrl: string;
}) {
  const router = useRouter();
  const [fresh, setFresh] = useState<string | null>(null); // the key, while it is on screen
  const [working, setWorking] = useState(false);
  const [confirm, setConfirm] = useState<"new" | "remove" | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  async function call(method: "POST" | "DELETE"): Promise<{ ok: boolean; key?: string; message?: string }> {
    try {
      const res = await fetch("/api/setup/mcp-key", { method, headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = await res.json().catch(() => ({}));
      return {
        ok: res.ok,
        key: typeof data.key === "string" ? data.key : undefined,
        message: typeof data.message === "string" ? data.message : undefined,
      };
    } catch {
      return { ok: false, message: "Couldn't reach the site. Check your internet connection and try again." };
    }
  }

  async function make() {
    setWorking(true);
    setNotice(null);
    const r = await call("POST");
    setWorking(false);
    setConfirm(null);
    if (r.ok && r.key) {
      setFresh(r.key);
      router.refresh();
    } else {
      setNotice({ tone: "warn", title: "No key was made", text: r.message ?? "Please try again." });
    }
  }

  async function remove() {
    setWorking(true);
    setNotice(null);
    const r = await call("DELETE");
    setWorking(false);
    setConfirm(null);
    if (r.ok) {
      setFresh(null);
      router.refresh();
    } else {
      setNotice({ tone: "warn", title: "The key wasn't removed", text: r.message ?? "Please try again." });
    }
  }

  const commandFor = (key: string) => `claude mcp add --transport http --scope user desgro ${mcpUrl} --header "Authorization: Bearer ${key}"`;
  const disabled = working || demo || !canSave;

  return (
    <div>
      {fresh && (
        <div className="keyfresh">
          <Callout tone="ok" title="Your connection key is ready">
            Copy it now and keep it somewhere safe, like a password manager. <strong>It can&apos;t be shown again.</strong> If you lose it,
            just make a new one.
          </Callout>
          <p className="keyfresh-label">Your key</p>
          <div className="code">
            <code data-testid="mcp-key">{fresh}</code>
            <CopyButton text={fresh} />
          </div>
          <p className="keyfresh-label">To connect Claude Code, paste this in a terminal, once</p>
          <div className="code">
            <code>{commandFor(fresh)}</code>
            <CopyButton text={commandFor(fresh)} />
          </div>
          <div className="btn-row">
            <button type="button" className="btn btn-primary" onClick={() => setFresh(null)}>
              I&apos;ve copied it
            </button>
          </div>
        </div>
      )}

      {!fresh && source === null && (
        <>
          <div className="btn-row" style={{ marginTop: 14 }}>
            <button type="button" className="btn btn-primary" onClick={make} disabled={disabled}>
              {working ? "Making the key…" : "Create my connection key"}
            </button>
          </div>
          {!canSave && !demo && (
            <p className="muted small">This site can&apos;t remember settings yet, so it can&apos;t keep a key. See the note at the top of this page.</p>
          )}
        </>
      )}

      {!fresh && source !== null && (
        <>
          <p className="keyline">
            <span className="keyline-label">Connection key</span>
            <span className="muted small">
              {source === "saved"
                ? `made${createdLabel ? ` on ${createdLabel}` : ""}, kept as a fingerprint only`
                : "set by whoever runs this site"}
            </span>
          </p>
          {confirm === null && (
            <div className="btn-row">
              <button type="button" className="btn btn-secondary" onClick={() => setConfirm("new")} disabled={disabled}>
                Make a new key
              </button>
              {source === "saved" && (
                <button type="button" className="btn btn-ghost" onClick={() => setConfirm("remove")} disabled={disabled}>
                  Remove key
                </button>
              )}
            </div>
          )}
          {confirm === "new" && (
            <>
              <p className="muted small">
                The current key stops working straight away, in every app that uses it. You&apos;ll get the new one to copy once.
              </p>
              <div className="btn-row" style={{ marginTop: 8 }}>
                <button type="button" className="btn btn-primary" onClick={make} disabled={working}>
                  {working ? "Making the key…" : "Yes, make a new key"}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setConfirm(null)} disabled={working}>
                  Keep the current one
                </button>
              </div>
            </>
          )}
          {confirm === "remove" && (
            <>
              <p className="muted small">
                Apps using this key lose access straight away.
                {" "}Nothing else is changed. You can make a new key whenever you like.
              </p>
              <div className="btn-row" style={{ marginTop: 8 }}>
                <button type="button" className="btn btn-danger" onClick={remove} disabled={working}>
                  {working ? "Removing…" : "Yes, remove it"}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setConfirm(null)} disabled={working}>
                  Keep it
                </button>
              </div>
            </>
          )}
        </>
      )}

      {notice && (
        <div style={{ marginTop: 12 }}>
          <Callout tone={notice.tone} title={notice.title}>
            {notice.text}
          </Callout>
        </div>
      )}
    </div>
  );
}
