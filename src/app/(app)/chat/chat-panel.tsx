"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "@/components/icons";
import MicButton from "@/components/mic-button";
import {
  MAX_QUESTION_CHARS,
  chatStore,
  confirmCard,
  declineCard,
  newChat,
  send,
  stop,
  type Card,
  type UiMessage,
} from "./chat-store";
import TranslatableText from "./translation";

const SUGGESTIONS = [
  "What's on my plate today?",
  "Which emails need a reply?",
  "What meetings do I have this week?",
  "Which follow-ups are due?",
];

export default function ChatPanel({ initialQuestion, voice }: { initialQuestion: string; voice: boolean }) {
  const { messages, busy, status } = useSyncExternalStore(chatStore.subscribe, chatStore.getSnapshot, chatStore.getServerSnapshot);
  const [draft, setDraft] = useState(initialQuestion);
  const box = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);

  // Keep the newest words in view while an answer is being written.
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [messages, status]);

  function grow() {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }

  /** Spoken words go into the box, after anything already typed, to be checked before sending. */
  function heard(text: string) {
    setDraft((d) => (d.trim() ? `${d.trimEnd()} ${text}` : text).slice(0, MAX_QUESTION_CHARS));
    requestAnimationFrame(() => {
      grow();
      // With a keyboard, Enter should send it. On a phone, don't throw the on-screen keyboard up.
      if (window.matchMedia("(pointer: fine)").matches) box.current?.focus();
    });
  }

  function submit(text: string) {
    if (!text.trim() || busy) return;
    setDraft("");
    if (box.current) box.current.style.height = "auto";
    void send(text);
  }

  const empty = messages.length === 0;
  const waiting = messages[messages.length - 1];
  const showThinking = busy && waiting?.role === "assistant" && !waiting.text && waiting.cards.length === 0;

  return (
    <div className="chat">
      <div className="chat-log" role="log" aria-live="polite" aria-label="Conversation">
        {empty && (
          <div className="chat-empty">
            <p className="chat-empty-title">Hi, I&apos;m Nila. How can I help today?</p>
            <p className="muted">Ask in your own words. I can look at your calendar, your email and your tracker.</p>
            <ul className="prompts">
              {SUGGESTIONS.map((s) => (
                <li key={s}>
                  <button type="button" className="chip" onClick={() => submit(s)} disabled={busy}>
                    {s}
                  </button>
                </li>
              ))}
            </ul>
            <p className="muted small">
              You can also ask for changes: &ldquo;Add a task: send the quote&rdquo; or &ldquo;Move my 3 pm meeting to
              tomorrow&rdquo;. I&apos;ll show you what I&apos;m about to do and wait for your OK.
            </p>
          </div>
        )}

        {messages.map((m, i) => (
          <Message key={m.id} m={m} last={i === messages.length - 1} busy={busy} voice={voice} />
        ))}

        {showThinking && (
          <p className="chat-status" aria-live="polite">
            <span className="dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            {status || "Thinking…"}
          </p>
        )}
        {busy && !showThinking && status && <p className="chat-status">{status}</p>}
        <div ref={end} className="chat-end" />
      </div>

      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          submit(draft);
        }}
      >
        <label htmlFor="chat-box" className="sr-only">
          Your question
        </label>
        <textarea
          id="chat-box"
          ref={box}
          rows={1}
          value={draft}
          maxLength={MAX_QUESTION_CHARS}
          placeholder="Ask about your day…"
          autoFocus={initialQuestion.length > 0}
          onChange={(e) => {
            setDraft(e.target.value);
            grow();
          }}
          onKeyDown={(e) => {
            // Enter sends; Shift+Enter makes a new line. (Not while an input method is composing a character.)
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit(draft);
            }
          }}
        />
        {voice && <MicButton onText={heard} />}
        {busy ? (
          <button type="button" className="btn btn-secondary" onClick={stop}>
            Stop
          </button>
        ) : (
          <button type="submit" className="btn btn-primary" disabled={!draft.trim()}>
            Send
          </button>
        )}
      </form>

      <p className="chat-foot muted small">
        Nila can make mistakes, so check anything important.
        {!empty && (
          <>
            {" "}
            <button type="button" className="linkbtn" onClick={newChat}>
              Start a new chat
            </button>
          </>
        )}
      </p>
    </div>
  );
}

function Message({ m, last, busy, voice }: { m: UiMessage; last: boolean; busy: boolean; voice: boolean }) {
  if (m.role === "user") {
    return (
      <div className="msg msg-user">
        <p translate="no">{m.text}</p>
      </div>
    );
  }
  const writing = last && busy;
  return (
    <div className="msg msg-bot">
      {m.text &&
        (voice && !writing ? (
          <TranslatableText text={m.text} />
        ) : (
          // While it is still being written it is left alone, so half a sentence is never sent off to be translated.
          <p className="msg-text" translate={writing ? "no" : undefined}>
            {m.text}
          </p>
        ))}
      {m.cards.map((c) => (c.kind === "approval" ? <ApprovalCard key={c.id} c={c} /> : <PendingCard key={c.id} c={c} />))}
      {m.error && (
        <p className="msg-error" role="alert">
          {m.error}
        </p>
      )}
      {m.stopped && !writing && <p className="muted small">Stopped.</p>}
    </div>
  );
}

function ApprovalCard({ c }: { c: Extract<Card, { kind: "approval" }> }) {
  return (
    <div className="chat-card">
      <p className="chat-card-title">
        <Icon name="check" size={16} /> Ready for you to look over
      </p>
      <p>{c.summary}</p>
      {c.changes.length > 0 && (
        <dl className="chat-lines">
          {c.changes.map((x, i) => (
            <div key={i}>
              <dt>{x.field}</dt>
              <dd translate="no">
                {x.from ? <span className="was">{x.from}</span> : null}
                {x.from && x.to ? " → " : null}
                {x.to}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {c.warnings.map((w, i) => (
        <p key={i} className="chat-warn small">
          {w}
        </p>
      ))}
      <div className="btn-row">
        <a className="btn btn-primary" href={c.url} target="_blank" rel="noopener noreferrer">
          Review and approve
        </a>
      </div>
      <p className="muted small">
        Opens a page where you can check every detail. Nothing changes until you press the button there. Good for {c.expiresInMinutes} minutes.
      </p>
    </div>
  );
}

function PendingCard({ c }: { c: Extract<Card, { kind: "pending" }> }) {
  const settled = c.state === "done" || c.state === "declined" || c.state === "failed";
  return (
    <div className={`chat-card${c.state === "done" ? " chat-card-done" : ""}`}>
      <p className="chat-card-title">{c.title}</p>
      <dl className="chat-lines">
        {c.lines.map((l, i) => (
          <div key={i}>
            <dt>{l.label}</dt>
            <dd translate="no">{l.value}</dd>
          </div>
        ))}
      </dl>

      {!settled && (
        <div className="btn-row">
          <button type="button" className="btn btn-primary" onClick={() => void confirmCard(c.id)} disabled={c.state === "working"}>
            {c.state === "working" ? "Working…" : "Confirm"}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => declineCard(c.id)} disabled={c.state === "working"}>
            Not now
          </button>
        </div>
      )}
      {c.state === "done" && (
        <p className="chat-result">
          <Icon name="check" size={16} /> {c.message ?? "Done."}
        </p>
      )}
      {c.state === "declined" && <p className="muted small">Skipped. Nothing was changed.</p>}
      {c.state === "failed" && (
        <p className="msg-error" role="alert">
          {c.message ?? "That didn't go through."}
        </p>
      )}
      {c.state === "open" && <p className="muted small">Nothing happens until you press Confirm.</p>}
    </div>
  );
}
