"use client";

/**
 * The language picker at the top of the app, and the thing that does the translating. With Malayalam or Hindi
 * chosen, the words on screen are sent to Sarvam and swapped in place; "English" shows the app as written.
 *
 * Anything marked translate="no" is left exactly as it is: keys, the exact values of a change waiting for
 * approval, and what the owner typed. Code and input boxes are never read.
 */
import { useEffect, useId, useSyncExternalStore } from "react";
import { Icon } from "@/components/icons";
import { LANGUAGES, LANGUAGE_NAMES, isLanguage, scriptLanguage, type Language } from "@/lib/sarvam/languages";

const KEY = "dg_lang";
/** Translations already paid for are remembered in this browser, up to this many. */
const KEEP = 1500;

const listeners = new Set<() => void>();
let chosen: Language | undefined;
let problem = "";

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const changed = () => listeners.forEach((l) => l());

function readChoice(): Language {
  try {
    const saved = localStorage.getItem(KEY);
    return isLanguage(saved) ? saved : "en-IN";
  } catch {
    return "en-IN";
  }
}
/** The language chosen at the top of the app. Browser only. */
export const getLanguage = () => (chosen ??= readChoice());
const serverLanguage = (): Language => "en-IN";

function setLanguage(next: Language) {
  chosen = next;
  problem = "";
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* private mode: the choice just won't be remembered */
  }
  changed();
}

function setProblem(next: string) {
  if (next === problem) return;
  problem = next;
  changed();
}

export function LanguageSwitcher() {
  const id = useId();
  const language = useSyncExternalStore(subscribe, getLanguage, serverLanguage);
  const trouble = useSyncExternalStore(subscribe, () => problem, () => "");
  return (
    <div className="langpick" translate="no">
      {trouble && (
        <span className="langpick-problem" role="alert">
          {trouble}
        </span>
      )}
      <Icon name="globe" size={17} />
      <label className="sr-only" htmlFor={id}>
        Language
      </label>
      <select id={id} value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
        {LANGUAGES.map((code) => (
          <option key={code} value={code}>
            {LANGUAGE_NAMES[code]}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Mounted once. Does nothing while the language is English. */
export function PageTranslator() {
  const language = useSyncExternalStore(subscribe, getLanguage, serverLanguage);
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".app");
    if (language === "en-IN" || !root) return;
    return translatePage(root, language);
  }, [language]);
  return null;
}

/** Translates what is on screen now and whatever appears later. Returns the way back to the original. */
function translatePage(root: HTMLElement, language: Language): () => void {
  type Swap = { source: string; shown: string };
  const texts = new Map<Text, Swap>();
  const hints = new Map<Element, Swap>(); // grey "placeholder" words inside boxes
  const storeKey = `dg_tr_${language}`;
  const cache = new Map<string, string>();
  const waiting = new Set<string>();
  const failed = new Set<string>(); // left alone after a failure, so nothing loops
  const retried = new Set<string>();
  let stopped = false;
  let sending = false;
  let timer = 0;

  try {
    for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem(storeKey) ?? "{}") as Record<string, string>)) cache.set(k, v);
  } catch {
    /* start with nothing remembered */
  }

  // Words worth sending: has letters, isn't already in this language, and isn't an address, link or file name.
  const worth = (s: string) => /\p{L}/u.test(s) && scriptLanguage(s) !== language && !(!/\s/.test(s) && /[@/\\]|\.\w/.test(s));

  /** The translation of `value` if we have it (keeping the spaces around it); otherwise ask for it. */
  function lookUp(value: string): Swap | null {
    const key = value.trim();
    if (!worth(key)) return null;
    const done = cache.get(key);
    if (done !== undefined) return { source: value, shown: value.replace(key, () => done) };
    if (!failed.has(key)) waiting.add(key);
    return null;
  }

  function scan() {
    if (stopped) return;
    for (const node of texts.keys()) if (!node.isConnected) texts.delete(node);

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const value = node.nodeValue ?? "";
      if (texts.get(node)?.shown === value) continue;
      if (node.parentElement?.closest('[translate="no"],script,style,noscript,code,pre,textarea,select')) continue;
      const swap = lookUp(value);
      if (!swap) continue;
      texts.set(node, swap);
      node.nodeValue = swap.shown;
    }
    for (const el of root.querySelectorAll("[placeholder]")) {
      const value = el.getAttribute("placeholder") ?? "";
      if (hints.get(el)?.shown === value || el.closest('[translate="no"]')) continue;
      const swap = lookUp(value);
      if (!swap) continue;
      hints.set(el, swap);
      el.setAttribute("placeholder", swap.shown);
    }
    void send();
  }

  async function send() {
    if (sending || waiting.size === 0) return;
    const batch: string[] = [];
    let size = 0;
    for (const s of waiting) {
      if (s.length > 7000) {
        waiting.delete(s);
        failed.add(s);
        continue;
      }
      if (batch.length >= 24 || size + s.length > 7000) break; // small, so the page fills in as it goes
      batch.push(s);
      size += s.length;
    }
    if (!batch.length) return;
    sending = true;
    try {
      const res = await fetch("/api/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ texts: batch, target: language }),
      });
      const body = (await res.json().catch(() => ({}))) as { texts?: string[]; message?: string };
      if (!res.ok || !Array.isArray(body.texts)) throw new Error(body.message ?? "Couldn't translate this page.");
      batch.forEach((s, i) => cache.set(s, body.texts![i]));
      try {
        localStorage.setItem(storeKey, JSON.stringify(Object.fromEntries([...cache].slice(-KEEP))));
      } catch {
        /* storage full: translations just aren't remembered */
      }
      if (!stopped) setProblem("");
    } catch (e) {
      batch.forEach((s) => failed.add(s));
      // Once more in a while: Sarvam allows only so many requests a minute.
      const again = batch.filter((s) => !retried.has(s));
      again.forEach((s) => retried.add(s));
      window.setTimeout(() => {
        again.forEach((s) => failed.delete(s));
        scan();
      }, 45_000);
      if (!stopped) setProblem(e instanceof Error ? e.message : "Couldn't translate this page.");
    } finally {
      batch.forEach((s) => waiting.delete(s));
      sending = false;
    }
    scan();
  }

  const later = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(scan, 250);
  };
  const observer = new MutationObserver(later);
  observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["translate", "placeholder"] });
  later(); // after the page has finished waking up

  return () => {
    stopped = true;
    window.clearTimeout(timer);
    observer.disconnect();
    for (const [node, s] of texts) if (node.nodeValue === s.shown) node.nodeValue = s.source;
    for (const [el, s] of hints) if (el.getAttribute("placeholder") === s.shown) el.setAttribute("placeholder", s.source);
  };
}
