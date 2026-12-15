/**
 * The conversation, kept in this browser (the server remembers nothing between questions). Written as a small
 * external store so the page can read it with useSyncExternalStore: the first paint matches the server, and the
 * saved conversation appears right after, with no flicker or mismatch.
 *
 * Browser only. Nothing here is imported by server code.
 */

export type Line = { label: string; value: string };

export type Card =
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
      state: "open" | "working" | "done" | "declined" | "failed";
      message?: string;
    };

export type UiMessage = { id: string; role: "user" | "assistant"; text: string; cards: Card[]; error?: string; stopped?: boolean };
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

// ---------- what the model is told about earlier turns ----------

/** The words of one message plus a note about each card, so the assistant knows what was shown and what happened to it. */
function forTheModel(m: UiMessage): string {
  const notes = m.cards.map((c) => {
    if (c.kind === "approval") return `[A "Review and approve" button was shown for: ${c.summary}]`;
    switch (c.state) {
      case "done":
        return `[The owner pressed Confirm. ${c.message ?? "Done."}]`;
      case "declined":
        return `[The owner said no to: ${c.title}]`;
      case "failed":
        return `[Confirm was pressed for "${c.title}" but it didn't go through.]`;
      default:
        return `[A card was shown for: ${c.title}. It is waiting for the owner to press Confirm.]`;
    }
  });
  return [m.text.slice(0, 3000), ...notes].filter(Boolean).join("\n").slice(0, 3900);
}

// ---------- actions ----------

type Event =
  | { type: "text"; text: string }
  | { type: "status"; text: string }
  | { type: "approval"; url: string; summary: string; changes: { field: string; from: string | null; to: string | null }[]; warnings: string[]; expiresInMinutes: number }
  | { type: "pending"; token: string; title: string; lines: Line[]; expiresInMinutes: number }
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
      patchLast((m) => ({
        ...m,
        cards: [
          ...m.cards,
          { kind: "pending", id: uid(), state: "open", token: event.token, title: event.title, lines: event.lines, expiresInMinutes: event.expiresInMinutes },
        ],
      }));
      break;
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

  const user: UiMessage = { id: uid(), role: "user", text, cards: [] };
  const history = [...state.messages, user].map((m) => ({ role: m.role, content: forTheModel(m) }));
  set({ messages: [...state.messages, user, { id: uid(), role: "assistant", text: "", cards: [] }], busy: true, status: "Thinking…" });

  abort = new AbortController();
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: history }),
      signal: abort.signal,
    });
    if (!res.ok || !res.body) {
      const body = (await res.json().catch(() => ({}))) as { message?: unknown };
      const signedOut = res.status === 401;
      patchLast((m) => ({
        ...m,
        error: signedOut
          ? "You've been signed out. Refresh the page to sign in again."
          : typeof body.message === "string"
            ? body.message
            : "Couldn't reach the assistant. Try again in a moment.",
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
    set({ ...state, busy: false, status: "" });
  }
}

export function stop() {
  abort?.abort();
}

export function newChat() {
  abort?.abort();
  set(EMPTY);
}

export async function confirmCard(cardId: string): Promise<void> {
  const card = state.messages.flatMap((m) => m.cards).find((c) => c.kind === "pending" && c.id === cardId);
  if (!card || card.kind !== "pending" || card.state !== "open") return;
  patchCard(cardId, (c) => ({ ...c, state: "working" }));
  try {
    const res = await fetch("/api/chat/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: card.token }),
    });
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: unknown };
    const message = typeof body.message === "string" ? body.message : res.ok ? "Done." : "That didn't go through.";
    patchCard(cardId, (c) => ({ ...c, state: res.ok && body.ok ? "done" : "failed", message }));
  } catch {
    patchCard(cardId, (c) => ({ ...c, state: "failed", message: "Couldn't reach the app. Check your connection and try again." }));
  }
}

export function declineCard(cardId: string) {
  patchCard(cardId, (c) => (c.state === "open" ? { ...c, state: "declined" } : c));
}
