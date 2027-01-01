/**
 * The conversation, kept in this browser (the server remembers nothing between questions). Written as a small
 * external store so the page can read it with useSyncExternalStore: the first paint matches the server, and the
 * saved conversation appears right after, with no flicker or mismatch.
 *
 * Browser only. Nothing here is imported by server code.
 */

import { getLanguage } from "@/components/language";
import { getReplyLanguage } from "@/components/reply-language";
import { getVoice } from "@/components/voice-choice";
import { replyScript } from "@/lib/chat/reply-language";
import { toldHistory } from "@/lib/chat/told";
import { isSendIt, newMailLine, sentLine } from "@/lib/chat/voice-mail";
import type { MeetShare } from "@/lib/whatsapp";
import { getWorkbook } from "./file-store";
import { forgetPdfs, keepPdf, listPdfs, pdfAsBase64 } from "./pdf-store";

export type Line = { label: string; value: string };

export type Card =
  | { kind: "file"; id: string; name: string; pages: number }
  | { kind: "allow"; id: string; url: string; state?: "done" | "missed" }
  | {
      kind: "approval";
      id: string;
      url: string;
      summary: string;
      changes: { field: string; from: string | null; to: string | null }[];
      warnings: string[];
      expiresInMinutes: number;
    }
  | {
      kind: "pending";
      id: string;
      token: string;
      title: string;
      lines: Line[];
      expiresInMinutes: number;
      /** An email to send: saying "send it" also confirms it, unless there is a warning. */
      email?: boolean;
      warnings?: string[];
      /** The id of the email it answers, so a corrected version still answers the same one. */
      replyTo?: string;
      /** Fingerprints of the PDFs that go with it. */
      attached?: string[];
      state: "open" | "working" | "done" | "declined" | "failed";
      message?: string;
      /** The Google Meet that pressing Confirm made. */
      share?: MeetShare;
    };

export type UiMessage = { id: string; role: "user" | "assistant"; text: string; cards: Card[]; error?: string; stopped?: boolean; from?: "app"; mailIds?: string[] };
// `from: "app"` marks words the app itself put in the conversation: new mail arriving (with its ids), or an email sent.
export type ChatState = { messages: UiMessage[]; busy: boolean; status: string };

const KEY = "dg_chat_v1";
const KEEP = 40;
/** Longest question the box accepts. The server allows a little more, for the notes added to earlier answers. */
export const MAX_QUESTION_CHARS = 3000;

const EMPTY: ChatState = { messages: [], busy: false, status: "" };
let state: ChatState = EMPTY;
let loaded = false;
let abort: AbortController | null = null;
const listeners = new Set<() => void>();

const uid = () => Math.random().toString(36).slice(2, 10);

function load() {
  loaded = true;
  try {
    const raw = localStorage.getItem(KEY);
    const saved = raw ? (JSON.parse(raw) as unknown) : null;
    if (Array.isArray(saved)) {
      const messages = saved.filter(
        (m): m is UiMessage => !!m && typeof m === "object" && (m.role === "user" || m.role === "assistant") && typeof m.text === "string" && Array.isArray(m.cards)
      );
      // An answer that was cut off by a reload has nothing in it; a card that was mid-press is open again.
      while (messages.length && messages[messages.length - 1].role === "assistant" && !messages[messages.length - 1].text && messages[messages.length - 1].cards.length === 0 && !messages[messages.length - 1].error) {
        messages.pop();
      }
      for (const m of messages) for (const c of m.cards) if (c.kind === "pending" && c.state === "working") c.state = "open";
      state = { ...EMPTY, messages };
    }
  } catch {
    /* unreadable or blocked storage: start fresh */
  }
}

let saveTimer: number | undefined;
function save() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state.messages.slice(-KEEP)));
    } catch {
      /* private mode or full: the conversation just won't survive a reload */
    }
  }, 250);
}

function set(next: ChatState) {
  state = next;
  save();
  listeners.forEach((l) => l());
}

export const chatStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot(): ChatState {
    if (!loaded && typeof window !== "undefined") load();
    return state;
  },
  getServerSnapshot(): ChatState {
    return EMPTY;
  },
};

function patchLast(change: (m: UiMessage) => UiMessage) {
  const messages = [...state.messages];
  const last = messages[messages.length - 1];
  if (!last) return;
  messages[messages.length - 1] = change(last);
  set({ ...state, messages });
}

function patchCard(cardId: string, change: (c: Extract<Card, { kind: "pending" }>) => Extract<Card, { kind: "pending" }>) {
  set({
    ...state,
    messages: state.messages.map((m) => ({
      ...m,
      cards: m.cards.map((c) => (c.kind === "pending" && c.id === cardId ? change(c) : c)),
    })),
  });
}

function markAllow(to: "done" | "missed") {
  if (!state.messages.some((m) => m.cards.some((c) => c.kind === "allow" && c.state !== to))) return;
  set({ ...state, messages: state.messages.map((m) => ({ ...m, cards: m.cards.map((c) => (c.kind === "allow" ? { ...c, state: to } : c)) })) });
}

/**
 * Back from Google's page. If the Allow button was the last thing on screen, the question that needed it is asked again,
 * so the owner doesn't have to. That only prepares the email: it still waits for their "send it".
 */
export function backFromGoogle(allowed: boolean) {
  const { messages, busy } = chatStore.getSnapshot();
  const waiting = messages[messages.length - 1]?.cards.some((c) => c.kind === "allow" && c.state !== "done");
  markAllow(allowed ? "done" : "missed");
  const question = messages.findLast((m) => m.role === "user")?.text;
  if (allowed && waiting && question && !busy) void send(question);
}

const madePdfs = () => state.messages.flatMap((m) => m.cards).filter((c) => c.kind === "file");

// ---------- actions ----------

type Event =
  | { type: "text"; text: string }
  | { type: "status"; text: string }
  | { type: "approval"; url: string; summary: string; changes: { field: string; from: string | null; to: string | null }[]; warnings: string[]; expiresInMinutes: number }
  | { type: "pending"; token: string; title: string; lines: Line[]; expiresInMinutes: number; email?: boolean; warnings?: string[]; replyTo?: string; attached?: string[] }
  | { type: "file"; name: string; pages: number; base64: string }
  | { type: "allow"; url: string }
  | { type: "error"; message: string }
  | { type: "done" };

function apply(event: Event) {
  switch (event.type) {
    case "text":
      patchLast((m) => ({ ...m, text: m.text + event.text }));
      if (state.status) set({ ...state, status: "" });
      break;
    case "status":
      set({ ...state, status: event.text });
      break;
    case "approval":
      patchLast((m) => ({
        ...m,
        cards: [
          ...m.cards,
          { kind: "approval", id: uid(), url: event.url, summary: event.summary, changes: event.changes, warnings: event.warnings, expiresInMinutes: event.expiresInMinutes },
        ],
      }));
      break;
    case "pending":
      if (event.email) markAllow("done"); // an email could be prepared, so sending is allowed
      patchLast((m) => ({
        ...m,
        cards: [
          ...m.cards,
          { kind: "pending", id: uid(), state: "open", token: event.token, title: event.title, lines: event.lines, expiresInMinutes: event.expiresInMinutes, email: event.email, warnings: event.warnings, replyTo: event.replyTo, attached: event.attached },
        ],
      }));
      break;
    case "allow":
      patchLast((m) => (m.cards.some((c) => c.kind === "allow") ? m : { ...m, cards: [...m.cards, { kind: "allow", id: uid(), url: event.url }] }));
      break;
    case "file": {
      const id = uid();
      keepPdf(id, event.base64);
      patchLast((m) => ({ ...m, cards: [...m.cards, { kind: "file", id, name: event.name, pages: event.pages }] }));
      break;
    }
    case "error":
      patchLast((m) => ({ ...m, error: event.message }));
      break;
    case "done":
      break;
  }
}

export async function send(question: string): Promise<void> {
  const text = question.trim().slice(0, MAX_QUESTION_CHARS);
  if (!text || state.busy) return;

  // Anything but "send it" closes an email that was waiting, so an older wording can never be sent by mistake.
  for (const c of state.messages.flatMap((m) => m.cards)) if (c.kind === "pending" && c.email) declineCard(c.id);

  const user: UiMessage = { id: uid(), role: "user", text, cards: [] };
  const body = { messages: toldHistory([...state.messages, user]), language: getLanguage(), reply: getReplyLanguage(), voice: getVoice(), workbook: getWorkbook() };
  chatActivity();
  set({ messages: [...state.messages, user, { id: uid(), role: "assistant", text: "", cards: [] }], busy: true, status: "Thinking…" });

  abort = new AbortController();
  try {
    const pdfs = (await listPdfs(madePdfs()).catch(() => [])).map(({ name, size, sha256 }) => ({ name, size, sha256 }));
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, pdfs }),
      signal: abort.signal,
    });
    if (!res.ok || !res.body) {
      const answer = (await res.json().catch(() => ({}))) as { message?: unknown };
      const signedOut = res.status === 401;
      patchLast((m) => ({
        ...m,
        error: signedOut
          ? "You've been signed out. Refresh the page to sign in again."
          : typeof answer.message === "string"
            ? answer.message
            : "Couldn't reach Nila. Try again in a moment.",
      }));
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;
        try {
          apply(JSON.parse(line) as Event);
        } catch {
          /* a damaged line is skipped; the rest of the answer still arrives */
        }
      }
    }
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") {
      patchLast((m) => ({ ...m, stopped: true }));
    } else {
      patchLast((m) => ({ ...m, error: "The connection dropped before the answer finished. Try again." }));
    }
  } finally {
    abort = null;
    chatActivity();
    set({ ...state, busy: false, status: "" });
  }
}

export function stop() {
  abort?.abort();
}

export function newChat() {
  abort?.abort();
  forgetPdfs(madePdfs().map((c) => c.id));
  set(EMPTY);
}

export async function confirmCard(cardId: string): Promise<void> {
  const card = state.messages.flatMap((m) => m.cards).find((c) => c.kind === "pending" && c.id === cardId);
  if (!card || card.kind !== "pending" || card.state !== "open") return;
  patchCard(cardId, (c) => ({ ...c, state: "working" }));
  try {
    const wanted = new Set(card.attached);
    const mine = wanted.size ? (await listPdfs(madePdfs())).filter((p) => wanted.delete(p.sha256)) : [];
    const pdfs = await Promise.all(mine.map((p) => pdfAsBase64(p.id)));
    const res = await fetch("/api/chat/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: card.token, ...(pdfs.length ? { pdfs } : {}) }),
    });
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: unknown; share?: MeetShare };
    const message = typeof body.message === "string" ? body.message : res.ok ? "Done." : "That didn't go through.";
    const share = typeof body.share?.url === "string" && body.share.url.startsWith("https://") ? body.share : undefined;
    patchCard(cardId, (c) => ({ ...c, state: res.ok && body.ok ? "done" : "failed", message, ...(share ? { share } : {}) }));
  } catch {
    patchCard(cardId, (c) => ({ ...c, state: "failed", message: "Couldn't reach the app. Check your connection and try again." }));
  }
}

export function declineCard(cardId: string) {
  patchCard(cardId, (c) => (c.state === "open" ? { ...c, state: "declined" } : c));
}

// ---------- email: "send it", and new mail arriving ----------

/**
 * The email that "send it" would send: only one that is waiting in the very last message, so a "yes" to some later
 * question can never send it. With a warning on it, the owner has to look and press Confirm.
 */
export function emailToSend(said: string): string | null {
  if (state.busy || !isSendIt(said)) return null;
  const waiting = (state.messages[state.messages.length - 1]?.cards ?? []).filter((c) => c.kind === "pending" && c.state === "open");
  const [card] = waiting;
  return waiting.length === 1 && card.kind === "pending" && card.email && !card.warnings?.length ? card.id : null;
}

/** Sends the email on a card, then says so in the conversation. `said` is what the owner said, if they didn't press. */
export async function confirmEmail(cardId: string, said?: string): Promise<void> {
  if (state.busy) return;
  const language = replyScript(getReplyLanguage());
  const added: UiMessage[] = [{ id: uid(), role: "assistant", text: "", cards: [], from: "app" }];
  if (said) added.unshift({ id: uid(), role: "user", text: said, cards: [] });
  set({ messages: [...state.messages, ...added], busy: true, status: "Sending…" });
  await confirmCard(cardId);
  const card = state.messages.flatMap((m) => m.cards).find((c) => c.id === cardId);
  // "Start a new chat" may have been pressed meanwhile: then there is nowhere to say it.
  if (card) patchLast((m) => ({ ...m, text: sentLine(card.kind === "pending" && card.state === "done", language) }));
  chatActivity();
  set({ ...state, busy: false, status: "" });
}

const QUIET_MS = 60_000;
const EMAIL_WAITING_MS = 5 * 60_000;
let lastActivity = 0;
/** Something is going on in the conversation, so new mail waits a little before it is announced. */
export function chatActivity() {
  lastActivity = Date.now();
}

const fresh = new Set<string>();
/** True once for a message the app added during this visit: the moment to say it aloud. */
export const takeFresh = (id: string): boolean => fresh.delete(id);

/** Tells the owner about new mail in the conversation. False if this isn't a good moment: ask again later. */
export function announceMail(mail: { id: string; from: string }[]): boolean {
  chatStore.getSnapshot(); // reads the saved conversation first, if the chat hasn't been opened yet
  const quiet = Date.now() - lastActivity;
  const last = state.messages[state.messages.length - 1];
  const emailWaiting = last?.cards.some((c) => c.kind === "pending" && c.email && c.state === "open");
  if (state.busy || quiet < (emailWaiting ? EMAIL_WAITING_MS : QUIET_MS)) return false;
  const message: UiMessage = {
    id: uid(),
    role: "assistant",
    text: newMailLine(mail.map((m) => m.from), replyScript(getReplyLanguage())),
    cards: [],
    from: "app",
    mailIds: mail.map((m) => m.id),
  };
  fresh.add(message.id);
  set({ ...state, messages: [...state.messages, message] });
  return true;
}
