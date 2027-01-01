"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { getVoice } from "@/components/voice-choice";

// A moment of silence. Playing it inside the click lets phones play the real sound that arrives a little later.
export const SILENCE = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

/** Only one thing is read at a time. */
let stopCurrent: (() => void) | null = null;

/** Takes the turn to speak: whatever was being read stops, and `stop` is called when something else wants to. */
export function claimSpeech(stop: () => void) {
  if (stopCurrent !== stop) stopCurrent?.();
  stopCurrent = stop;
}

/** Silences whatever is being read (used before the microphone opens). */
export const stopReading = () => stopCurrent?.();

/**
 * A button that reads some text aloud. `text` is asked when pressed, so it reads what is on screen then.
 * `latin`, asked then too, is for Manglish or Hinglish: which language words in English letters are in.
 */
export default function ReadAloud({ text, latin }: { text: () => string; latin?: () => string | undefined }) {
  const [state, setState] = useState<"idle" | "loading" | "playing">("idle");
  const [error, setError] = useState("");
  const player = useRef<HTMLAudioElement | null>(null);

  // Stop talking if the page is left.
  useEffect(
    () => () => {
      player.current?.pause();
      player.current = null;
    },
    []
  );

  function stop() {
    player.current?.pause();
    player.current = null;
    setState("idle");
  }

  async function play() {
    claimSpeech(stop);
    const audio = new Audio(SILENCE);
    player.current = audio;
    void audio.play().catch(() => {});
    setState("loading");
    setError("");
    try {
      const res = await fetch("/api/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: text(), voice: getVoice(), latin: latin?.() }),
      });
      const body = (await res.json().catch(() => ({}))) as { audio?: string[]; message?: string };
      if (player.current !== audio) return;
      if (!res.ok || !Array.isArray(body.audio)) throw new Error(body.message ?? "Couldn't read that aloud.");
      setState("playing");
      for (const piece of body.audio) {
        if (player.current !== audio) return;
        await new Promise<void>((resolve, reject) => {
          audio.onended = () => resolve();
          audio.onerror = () => reject(new Error("This browser couldn't play the sound."));
          audio.src = `data:audio/mpeg;base64,${piece}`;
          audio.play().catch(reject);
        });
      }
    } catch (e) {
      if (player.current !== audio) return;
      setError(e instanceof Error ? e.message : "Couldn't read that aloud.");
    }
    if (player.current === audio) {
      player.current = null;
      setState("idle");
    }
  }

  return (
    <>
      <button type="button" className="btn btn-secondary speak" onClick={state === "idle" ? () => void play() : stop}>
        <Icon name="volume" size={22} />
        <span>{state === "idle" ? "Read aloud" : state === "loading" ? "Getting the voice…" : "Stop reading"}</span>
      </button>
      {error && (
        <span className="msg-error" role="alert">
          {error}
        </span>
      )}
    </>
  );
}
