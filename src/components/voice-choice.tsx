"use client";

/** A man's or a woman's voice for everything the app reads aloud. Remembered in this browser. */
import { useSyncExternalStore } from "react";
import { Icon } from "@/components/icons";
import { VOICES, isVoice, type Voice } from "@/lib/sarvam/voices";

const KEY = "dg_voice";
const NAMES: Record<Voice, string> = { male: "Male", female: "Female" };

const listeners = new Set<() => void>();
let chosen: Voice | undefined;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function readChoice(): Voice {
  try {
    const saved = localStorage.getItem(KEY);
    return isVoice(saved) ? saved : "male";
  } catch {
    return "male";
  }
}
/** The voice chosen in this browser. Browser only. */
export const getVoice = () => (chosen ??= readChoice());
const serverVoice = (): Voice => "male";

function setVoice(next: Voice) {
  chosen = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* private mode: the choice just won't be remembered */
  }
  listeners.forEach((l) => l());
}

const useVoice = () => useSyncExternalStore(subscribe, getVoice, serverVoice);

/** Both choices side by side, for under the chat. */
export function VoicePicker() {
  const voice = useVoice();
  return (
    <span className="voicepick" role="group" aria-label="Voice">
      <span>Voice:</span>
      {VOICES.map((v) => (
        <button key={v} type="button" className="voicepick-btn" aria-pressed={voice === v} onClick={() => setVoice(v)}>
          {NAMES[v]}
        </button>
      ))}
    </span>
  );
}

/** One button that swaps the voice, for the side bar and the account menu (beside the light and dark switch). */
export function VoiceToggle({ className }: { className: string }) {
  const female = useVoice() === "female";
  return (
    <button type="button" className={className} onClick={() => setVoice(female ? "male" : "female")}>
      <Icon name="volume" size={19} />
      {/* Says what pressing it does: "Male voice" alone reads as the voice in use now. */}
      <span>{female ? "Use male voice" : "Use female voice"}</span>
    </button>
  );
}
