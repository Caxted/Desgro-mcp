"use client";

import { useRef, useState } from "react";
import ReadAloud from "@/components/read-aloud";
import { LANGUAGES, LANGUAGE_NAMES, type Language } from "@/lib/sarvam/languages";

/** A finished reply, with buttons to read it in another language or hear it. Translations are kept until the page is left. */
export default function TranslatableText({ text }: { text: string }) {
  const [shown, setShown] = useState<Language | null>(null);
  const [done, setDone] = useState<Partial<Record<Language, string>>>({});
  const [working, setWorking] = useState<Language | null>(null);
  const [error, setError] = useState("");
  const words = useRef<HTMLParagraphElement>(null);

  async function choose(target: Language) {
    setError("");
    if (done[target]) return setShown(target);
    setWorking(target);
    try {
      const res = await fetch("/api/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, target }),
      });
      const body = (await res.json().catch(() => ({}))) as { text?: unknown; message?: unknown };
      if (!res.ok || typeof body.text !== "string") {
        setError(typeof body.message === "string" ? body.message : "Couldn't translate that. Try again.");
        return;
      }
      const translated = body.text;
      setDone((d) => ({ ...d, [target]: translated }));
      setShown(target);
    } catch {
      setError("Couldn't reach the app. Check your connection and try again.");
    } finally {
      setWorking(null);
    }
  }

  return (
    <>
      {/* A language picked here wins over the one at the top of the page. The key makes a fresh paragraph each time. */}
      <p key={shown ?? "original"} ref={words} className="msg-text" lang={shown ?? undefined} translate={shown ? "no" : undefined}>
        {(shown && done[shown]) || text}
      </p>
      <div className="msg-langs" role="group" aria-label="Translate or listen to this reply">
        <ReadAloud text={() => words.current?.innerText ?? text} />
        <span className="muted small">Translate:</span>
        {LANGUAGES.map((code) => (
          <button
            key={code}
            type="button"
            className="linkbtn small"
            lang={code}
            translate="no"
            aria-pressed={shown === code}
            disabled={working !== null}
            onClick={() => void choose(code)}
          >
            {working === code ? "…" : LANGUAGE_NAMES[code]}
          </button>
        ))}
        {shown && (
          <button type="button" className="linkbtn small" onClick={() => setShown(null)}>
            Original
          </button>
        )}
      </div>
      {error && (
        <p className="msg-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
