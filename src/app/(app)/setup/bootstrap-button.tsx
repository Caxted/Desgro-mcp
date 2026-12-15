"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import CopyButton from "@/components/copy-button";
import { Callout, LinkButton } from "@/components/ui";

type Action = { label: string; href: string; external?: boolean };

type Result =
  | { kind: "ok"; url: string; id: string; created: boolean; saved: boolean }
  | { kind: "error"; title: string; message: string; action?: Action };

/** Creates (or just checks) the tracker spreadsheet. The server decides which; this only shows the outcome. */
export default function BootstrapButton({
  alreadyConfigured,
  disabled,
}: {
  alreadyConfigured: boolean;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function run() {
    setWorking(true);
    setResult(null);
    try {
      const res = await fetch("/api/setup/bootstrap", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setResult({
          kind: "error",
          title: typeof data.error === "string" ? data.error : "That didn't work",
          message: typeof data.message === "string" ? data.message : "Please try again in a minute.",
          action: data.action ?? undefined,
        });
      } else {
        const saved = data.saved !== false;
        setResult({ kind: "ok", url: data.url, id: data.spreadsheetId, created: Boolean(data.created), saved });
        if (saved) router.refresh(); // the Setup page then shows this step as done
      }
    } catch {
      setResult({
        kind: "error",
        title: "Couldn't reach the app",
        message: "Check that the app is still running, then try again.",
      });
    } finally {
      setWorking(false);
    }
  }

  // If the new sheet's id couldn't be saved, the button stays off. A second click would make a duplicate sheet.
  const justCreated = result?.kind === "ok" && result.created && !result.saved && !alreadyConfigured;

  return (
    <div>
      <button type="button" className="btn btn-primary" onClick={run} disabled={working || disabled || justCreated}>
        {working ? "Working…" : alreadyConfigured ? "Check my tracker" : "Create my tracker"}
      </button>

      {result?.kind === "ok" && (
        <Callout
          tone="ok"
          title={result.created ? "Your tracker is ready" : "Your tracker looks good"}
          actions={
            <LinkButton href={result.url} variant="secondary" small external>
              Open the sheet
            </LinkButton>
          }
        >
          {result.created && !result.saved ? (
            <>
              The sheet was created, but this site has nowhere to remember it yet. Whoever set the site up needs to add
              storage (see the note at the top of this page), or add this to the site&apos;s settings:
              <span className="code" style={{ marginTop: 10 }}>
                <code>GOOGLE_SHEET_ID={result.id}</code>
                <CopyButton text={`GOOGLE_SHEET_ID=${result.id}`} />
              </span>
            </>
          ) : result.created ? (
            "It's in your Google Drive, and this app already knows which sheet is yours. Nothing else to do."
          ) : (
            "The Clients, Tasks and Followups tabs are all in place."
          )}
        </Callout>
      )}

      {result?.kind === "error" && (
        <Callout
          tone="warn"
          title={result.title}
          actions={
            result.action && (
              <LinkButton href={result.action.href} variant="secondary" small external={result.action.external}>
                {result.action.label}
              </LinkButton>
            )
          }
        >
          {result.message}
        </Callout>
      )}
    </div>
  );
}
