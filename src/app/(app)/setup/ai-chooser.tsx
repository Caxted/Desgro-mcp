"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { PROVIDERS, PROVIDER_INFO, type Provider } from "@/lib/ai/providers";

/** Claude, ChatGPT or Gemini. Choosing one saves it straight away; each keeps its own key. */
export default function AiChooser({ current, disabled }: { current: Provider; disabled: boolean }) {
  const router = useRouter();
  const [working, setWorking] = useState<Provider | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function choose(provider: Provider) {
    setWorking(provider);
    setProblem(null);
    try {
      const res = await fetch("/api/setup/ai", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string };
      if (res.ok) router.refresh();
      else setProblem(data.message ?? "Please try again.");
    } catch {
      setProblem("Couldn't reach the site. Check your internet connection and try again.");
    }
    setWorking(null);
  }

  return (
    <fieldset className="choices" disabled={disabled || working !== null}>
      <legend className="keyform-label">Which AI should the assistant use?</legend>
      {PROVIDERS.map((p) => (
        <label key={p} className={(working ?? current) === p ? "choice on" : "choice"}>
          <input type="radio" name="ai" checked={(working ?? current) === p} onChange={() => void choose(p)} />
          <span translate="no">{PROVIDER_INFO[p].product}</span>
          <span className="muted small">{PROVIDER_INFO[p].company}</span>
        </label>
      ))}
      {problem && (
        <p className="msg-error" role="alert">
          {problem}
        </p>
      )}
    </fieldset>
  );
}
