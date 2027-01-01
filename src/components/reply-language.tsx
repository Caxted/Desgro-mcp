"use client";

/** The language Nila answers in, chosen under the chat. Malayalam until changed; remembered in this browser. */
import { useId, useSyncExternalStore } from "react";
import { DEFAULT_REPLY_LANGUAGE, REPLY_LANGUAGES, REPLY_LANGUAGE_NAMES, isReplyLanguage, type ReplyLanguage } from "@/lib/chat/reply-language";

const KEY = "dg_reply_lang";

const listeners = new Set<() => void>();
let chosen: ReplyLanguage | undefined;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function readChoice(): ReplyLanguage {
  try {
    const saved = localStorage.getItem(KEY);
    return isReplyLanguage(saved) ? saved : DEFAULT_REPLY_LANGUAGE;
  } catch {
    return DEFAULT_REPLY_LANGUAGE;
  }
}
/** The choice made in this browser. Browser only. */
export const getReplyLanguage = () => (chosen ??= readChoice());
const serverChoice = (): ReplyLanguage => DEFAULT_REPLY_LANGUAGE;

function setReplyLanguage(next: ReplyLanguage) {
  chosen = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* private mode: the choice just won't be remembered */
  }
  listeners.forEach((l) => l());
}

export function ReplyLanguagePicker() {
  const id = useId();
  const reply = useSyncExternalStore(subscribe, getReplyLanguage, serverChoice);
  return (
    <span className="replypick">
      <label htmlFor={id}>Nila replies in</label>
      <select id={id} translate="no" value={reply} onChange={(e) => setReplyLanguage(e.target.value as ReplyLanguage)}>
        {REPLY_LANGUAGES.map((code) => (
          <option key={code} value={code}>
            {REPLY_LANGUAGE_NAMES[code]}
          </option>
        ))}
      </select>
    </span>
  );
}
