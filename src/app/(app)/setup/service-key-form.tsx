"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Callout } from "@/components/ui";

/**
 * Where the owner pastes an OpenAI, Gemini or Sarvam key. It works like the Anthropic one: the server checks
 * it, keeps it sealed, and only ever tells the page its last four characters.
 */
export default function ServiceKeyForm({
  service,
  company,
  keysUrl,
  placeholder,
  source,
  hint,
  model,
  canSave,
  demo,
}: {
  service: "openai" | "gemini" | "sarvam";
  company: string;
  keysUrl: string;
  placeholder: string;
  /** "saved": pasted here earlier. "env": set by whoever runs the site. null: no key yet. */
  source: "saved" | "env" | null;
  hint: string | null;
  /** The model in use, for the AI services. undefined: this service has no model to choose. */
  model?: string | null;
  canSave: boolean;
  demo: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [wanted, setWanted] = useState("");
  const [working, setWorking] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const showForm = editing || source === null;
  const picksModel = model !== undefined;

  async function call(method: "POST" | "DELETE", body: object): Promise<string | null> {
    try {
      const res = await fetch("/api/setup/keys", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ service, ...body }),
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string };
      return res.ok ? null : (data.message ?? "Please try again.");
    } catch {
      return "Couldn't reach the site. Check your internet connection and try again.";
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!value.trim() || working) return;
    setWorking(true);
    setProblem(null);
    const failure = await call("POST", { key: value, model: wanted });
    setWorking(false);
    if (failure) return setProblem(failure);
    setValue(""); // the key leaves the page as soon as it is saved
    setEditing(false);
    router.refresh();
  }

  async function remove() {
    setWorking(true);
    setProblem(null);
    const failure = await call("DELETE", {});
    setWorking(false);
    setConfirmRemove(false);
    if (failure) return setProblem(failure);
    router.refresh();
  }

  return (
    <div>
      {source && !showForm && (
        <>
          <p className="keyline">
            <span className="keyline-label">Key in use</span>
            <code>{hint}</code>
            <span className="muted small">{source === "saved" ? "saved here" : "set by whoever runs this site"}</span>
          </p>
          {model && (
            <p className="muted small">
              Model: <code>{model}</code>
            </p>
          )}
          <div className="btn-row">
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
        </>
      )}

      {showForm && (
        <form onSubmit={save} className="keyform">
          <label htmlFor={`${service}-key`} className="keyform-label">
            {source ? `New ${company} key` : `Your ${company} key`}
          </label>
          <input
            id={`${service}-key`}
            className="keyform-input"
            type="password"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={placeholder}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            disabled={working || demo || !canSave}
          />
          {picksModel && (
            <>
              <label htmlFor={`${service}-model`} className="keyform-label" style={{ marginTop: 12 }}>
                Model (leave empty to choose automatically)
              </label>
              <input
                id={`${service}-model`}
                className="keyform-input"
                value={wanted}
                onChange={(e) => setWanted(e.target.value)}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                disabled={working || demo || !canSave}
              />
            </>
          )}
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
                  setProblem(null);
                }}
                disabled={working}
              >
                Cancel
              </button>
            )}
          </div>
          <p className="muted small keyform-help">
            Get a key from{" "}
            <a className="link" href={keysUrl} target="_blank" rel="noreferrer">
              {company}&apos;s key page
            </a>
            . We check it first (that check is free), then keep it encrypted on this site. It is never shown again. {company} bills you for
            what you use.
          </p>
        </form>
      )}

      {problem && (
        <div style={{ marginTop: 12 }}>
          <Callout tone="warn" title="That didn't work">
            {problem}
          </Callout>
        </div>
      )}
    </div>
  );
}
