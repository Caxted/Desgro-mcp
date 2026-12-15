"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Callout, LinkButton } from "@/components/ui";

type Notice = { tone: "ok" | "warn"; title: string; text?: string };

const CONSOLE_KEYS_URL = "https://console.anthropic.com/settings/keys";

/**
 * Where the owner pastes their Anthropic key. The server checks it, keeps it sealed, and only ever tells the
 * page its last four characters, so this box is the one and only time the key is typed in.
 */
export default function AssistantKeyForm({
  source,
  hint,
  canSave,
  demo,
}: {
  /** "saved": pasted here earlier. "env": set by whoever runs the site. null: no key yet. */
  source: "saved" | "env" | null;
  hint: string | null;
  canSave: boolean;
  demo: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [working, setWorking] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  // With no key the box is always open (also right after a key was removed: this component outlives the refresh).
  const showForm = editing || source === null;

  async function call(method: "POST" | "DELETE", body: object): Promise<{ ok: boolean; message?: string }> {
    try {
      const res = await fetch("/api/setup/anthropic-key", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, message: typeof data.message === "string" ? data.message : undefined };
    } catch {
      return { ok: false, message: "Couldn't reach the site. Check your internet connection and try again." };
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!value.trim() || working) return;
    setWorking(true);
    setNotice(null);
    const r = await call("POST", { key: value });
    setWorking(false);
    if (r.ok) {
      setValue(""); // the key leaves the page as soon as it is saved
      setEditing(false);
      router.refresh();
    } else {
      setNotice({ tone: "warn", title: "That key wasn't saved", text: r.message ?? "Please try again." });
    }
  }

  async function remove() {
    setWorking(true);
    setNotice(null);
    const r = await call("DELETE", {});
    setWorking(false);
    setConfirmRemove(false);
    if (r.ok) router.refresh();
    else setNotice({ tone: "warn", title: "The key wasn't removed", text: r.message ?? "Please try again." });
  }

  const form = (
    <form onSubmit={save} className="keyform">
      <label htmlFor="anthropic-key" className="keyform-label">
        {source ? "New assistant key" : "Your assistant key"}
      </label>
      <input
        id="anthropic-key"
        className="keyform-input"
        type="password"
        name="anthropic-key"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="sk-ant-…"
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        disabled={working || demo || !canSave}
        aria-describedby="anthropic-key-help"
      />
      <div className="btn-row" style={{ marginTop: 12 }}>
        <button type="submit" className="btn btn-primary" disabled={working || demo || !canSave || !value.trim()}>
          {working ? "Checking…" : "Save key"}
        </button>
        {source && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setEditing(false);
              setValue("");
              setNotice(null);
            }}
            disabled={working}
          >
            Cancel
          </button>
        )}
      </div>
      <p id="anthropic-key-help" className="muted small keyform-help">
        We check it with Anthropic first (that check is free), then keep it encrypted on this site. It is never shown again, and
        it never comes back to your browser.
      </p>
      {!canSave && !demo && (
        <p className="muted small">This site can&apos;t remember settings yet, so it can&apos;t keep a key. See the note at the top of this page.</p>
      )}
    </form>
  );

  return (
    <div>
      {source && !showForm && (
        <>
          <p className="keyline">
            <span className="keyline-label">Key in use</span>
            <code>sk-ant-{hint}</code>
            <span className="muted small">{source === "saved" ? "saved here" : "set by whoever runs this site"}</span>
          </p>
          <div className="btn-row">
            <LinkButton href="/chat" variant="primary">
              Open the assistant
            </LinkButton>
            <button type="button" className="btn btn-secondary" onClick={() => setEditing(true)} disabled={demo}>
              Replace key
            </button>
            {source === "saved" &&
              (confirmRemove ? (
                <>
                  <button type="button" className="btn btn-danger" onClick={remove} disabled={working}>
                    {working ? "Removing…" : "Yes, remove it"}
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={() => setConfirmRemove(false)} disabled={working}>
                    Keep it
                  </button>
                </>
              ) : (
                <button type="button" className="btn btn-ghost" onClick={() => setConfirmRemove(true)} disabled={demo}>
                  Remove key
                </button>
              ))}
          </div>
          {confirmRemove && <p className="muted small">The assistant stops working until you paste a key again. Nothing else is lost.</p>}
        </>
      )}

      {showForm && (
        <>
          {source === null && (
            <ol className="keysteps">
              <li>
                Sign in at{" "}
                <a className="link" href={CONSOLE_KEYS_URL} target="_blank" rel="noreferrer">
                  console.anthropic.com
                </a>{" "}
                (create an account if you don&apos;t have one) and add a little credit under Billing.
              </li>
              <li>
                Open <strong>API keys</strong>, press <strong>Create key</strong>, give it any name (for example &ldquo;DesGro Daily&rdquo;) and copy it.
              </li>
              <li>Paste it below. The cost is billed to your Anthropic account by use, so set a monthly spend limit there if you like.</li>
            </ol>
          )}
          {source === null && (
            <div className="btn-row" style={{ marginTop: 0, marginBottom: 14 }}>
              <LinkButton href={CONSOLE_KEYS_URL} variant="secondary" small external>
                Open Anthropic&apos;s key page
              </LinkButton>
            </div>
          )}
          {form}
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
