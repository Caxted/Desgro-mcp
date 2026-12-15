"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";

/**
 * "Copy" for things people have to paste somewhere else (a command, a token).
 * Uses the browser clipboard, with a fallback for plain-http pages where it is blocked.
 */
export default function CopyButton({
  text,
  label = "Copy",
  className = "btn btn-secondary btn-sm",
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = legacyCopy(text);
    }
    setState(ok ? "copied" : "failed");
    window.setTimeout(() => setState("idle"), 2200);
  }

  return (
    <button type="button" className={className} onClick={copy} aria-live="polite">
      <Icon name={state === "copied" ? "check" : "copy"} size={15} />
      {state === "copied" ? "Copied" : state === "failed" ? "Press Ctrl+C to copy" : label}
    </button>
  );
}

function legacyCopy(text: string): boolean {
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}
