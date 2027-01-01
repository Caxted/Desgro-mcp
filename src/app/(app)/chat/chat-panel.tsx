"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import CopyButton from "@/components/copy-button";
import { Icon } from "@/components/icons";
import MicButton from "@/components/mic-button";
import { ReplyLanguagePicker } from "@/components/reply-language";
import { VoicePicker } from "@/components/voice-choice";
import WhatsAppLink from "@/components/whatsapp-link";
import { SharePdf } from "@/components/whatsapp-share";
import { meetInvite, type MeetShare } from "@/lib/whatsapp";
import {
  MAX_QUESTION_CHARS,
  backFromGoogle,
  chatActivity,
  chatStore,
  confirmCard,
  confirmEmail,
  declineCard,
  emailToSend,
  newChat,
  send,
  stop,
  takeFresh,
  type Card,
  type UiMessage,
} from "./chat-store";
import { FILE_TYPES } from "@/lib/workbook/types";
import { getPdf } from "./pdf-store";
import { closeFile, fileStore, openFile } from "./file-store";
import { feedSpeech, speakerStore, startSpeaking, stopSpeaking, unlockSpeech } from "./speaker";
import SpokenText from "./spoken-text";

const SUGGESTIONS = [
  "What's on my plate today?",
  "Read my new emails and tell me which need a reply",
  "How is my business doing?",
  "Which follow-ups are due?",
  "Which Google Sheets do I have?",
  "Make a PDF report of my day",
];
const EXPLAIN = "Explain this Excel file to me from start to finish.";

const SPEAK_KEY = "dg_speak";
const speakListeners = new Set<() => void>();
let speakChoice: boolean | undefined;
/** Whether answers are spoken. On unless the owner switched it off; remembered in this browser. */
const speakSetting = {
  subscribe(l: () => void) {
    speakListeners.add(l);
    return () => void speakListeners.delete(l);
  },
  get(): boolean {
    if (speakChoice === undefined) {
      try {
        speakChoice = localStorage.getItem(SPEAK_KEY) !== "off";
      } catch {
        speakChoice = true;
      }
    }
    return speakChoice;
  },
  set(on: boolean) {
    speakChoice = on;
    try {
      localStorage.setItem(SPEAK_KEY, on ? "on" : "off");
    } catch {
      /* private mode: just for this visit */
    }
    speakListeners.forEach((l) => l());
  },
};

export default function ChatPanel({ initialQuestion, voice, allowed }: { initialQuestion: string; voice: boolean; allowed?: "yes" | "no" }) {
  const { messages, busy, status } = useSyncExternalStore(chatStore.subscribe, chatStore.getSnapshot, chatStore.getServerSnapshot);
  const file = useSyncExternalStore(fileStore.subscribe, fileStore.get, fileStore.getServer);
  const speaker = useSyncExternalStore(speakerStore.subscribe, speakerStore.get, speakerStore.getServer);
  const speakOn = useSyncExternalStore(speakSetting.subscribe, speakSetting.get, () => true);
  const picker = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(initialQuestion);
  const box = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);

  // Keep the newest words in view while an answer is being written.
  useEffect(() => {
    if (messages.length > 0) end.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }, [messages, status]);

  // Say the answer as it is written. Only an answer that was asked for in this visit: submit() starts it.
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (last?.role !== "assistant") return;
    // New mail has just been announced: nobody pressed anything, so the voice is started here.
    if (last.mailIds) {
      const soon = window.setTimeout(() => {
        if (!takeFresh(last.id) || !voice || !speakSetting.get()) return;
        startSpeaking();
        feedSpeech(last.text, true);
      });
      return () => window.clearTimeout(soon);
    }
    feedSpeech(last.text, !busy);
  }, [messages, busy, voice]);
  useEffect(() => stopSpeaking, []);
  useEffect(() => {
    if (!allowed) return;
    window.history.replaceState(null, "", "/chat"); // so a refresh doesn't do it again
    backFromGoogle(allowed === "yes");
  }, [allowed]);

  function grow() {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }

  /** Spoken words are sent straight away, after anything already typed. Changes still wait for a Confirm press. */
  function heard(text: string) {
    const all = (draft.trim() ? `${draft.trimEnd()} ${text}` : text).slice(0, MAX_QUESTION_CHARS);
    if (busy) setDraft(all);
    else submit(all);
  }

  /** Opens a file, then explains it without being asked. */
  async function choose(chosen: File | undefined) {
    if (!chosen) return;
    unlock();
    if ((await openFile(chosen)) && !chatStore.getSnapshot().busy) submit(EXPLAIN, true);
  }

  /** Browsers only allow sound that follows a press, so this runs inside one. */
  function unlock() {
    chatActivity();
    if (voice && speakOn) unlockSpeech();
  }

  function submit(text: string, keepDraft = false) {
    if (!text.trim() || busy) return;
    const email = emailToSend(text);
    if (!keepDraft) {
      setDraft("");
      if (box.current) box.current.style.height = "auto";
    }
    if (voice && speakOn) {
      unlock();
      startSpeaking();
    }
    void (email ? confirmEmail(email, text) : send(text));
  }

  /** Confirm on a card. An email is followed by Nila saying that it went. */
  function confirm(card: PendingOne) {
    if (!card.email) return void confirmCard(card.id);
    if (busy) return;
    if (voice && speakOn) {
      unlock();
      startSpeaking();
    }
    void confirmEmail(card.id);
  }

  function halt() {
    stop();
    stopSpeaking();
  }

  const empty = messages.length === 0;
  const waiting = messages[messages.length - 1];
  const showThinking = busy && waiting?.role === "assistant" && !waiting.text && waiting.cards.length === 0;

  return (
    <div
      className="chat"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        void choose(e.dataTransfer.files[0]);
      }}
    >
      <div className="chat-log" role="log" aria-live="polite" aria-label="Conversation">
        {empty && (
          <div className="chat-empty">
            <p className="chat-empty-title">Hi, I&apos;m Nila. How can I help today?</p>
            <p className="muted">
              {voice ? "Press the microphone and just talk to me. " : "Ask in your own words. "}I can read your emails, look things up in your Google Sheets, explain an Excel file, and check your calendar and accounts.
            </p>
            {voice && <MicButton big onText={heard} onStart={unlock} disabled={busy} />}
            <ul className="prompts">
              {SUGGESTIONS.map((s) => (
                <li key={s}>
                  <button type="button" className="chip" onClick={() => submit(s)} disabled={busy}>
                    {s}
                  </button>
                </li>
              ))}
              <li>
                <button type="button" className="chip" onClick={() => (file.book ? submit(EXPLAIN) : picker.current?.click())} disabled={busy || file.opening}>
                  Explain my Excel file
                </button>
              </li>
            </ul>
            <p className="muted small">
              You can also ask for changes: &ldquo;Add a task: send the quote&rdquo; or &ldquo;Move my 3 pm meeting to
              tomorrow&rdquo;. I&apos;ll show you what I&apos;m about to do and wait for your OK.
            </p>
          </div>
        )}

        {messages.map((m, i) => (
          <Message key={m.id} m={m} last={i === messages.length - 1} busy={busy} voice={voice} onConfirm={confirm} />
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

      {(file.book || file.opening || file.problem || speaker.speaking || speaker.problem) && (
        <div className="chat-tray">
          {file.opening && <span className="filechip">Opening the file…</span>}
          {file.book && !file.opening && (
            <span className="filechip">
              <Icon name="sheet" size={16} />
              <span className="filechip-name" translate="no" title={file.book.name}>
                {file.book.name}
              </span>
              <button type="button" className="linkbtn" aria-label="Close this file" title="Close this file" onClick={closeFile} disabled={busy}>
                <Icon name="x" size={15} />
              </button>
            </span>
          )}
          {speaker.speaking && (
            <button type="button" className="chip" onClick={stopSpeaking}>
              Stop talking
            </button>
          )}
          {(file.problem || speaker.problem) && (
            <p className="msg-error" role="alert">
              {file.problem || speaker.problem}
            </p>
          )}
        </div>
      )}

      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          submit(draft);
        }}
      >
        <input
          ref={picker}
          type="file"
          accept={FILE_TYPES}
          hidden
          onChange={(e) => {
            void choose(e.target.files?.[0]);
            e.target.value = ""; // so the same file can be chosen again after it was changed
          }}
        />
        <button type="button" className="btn btn-ghost mic-btn" aria-label="Open Excel" title="Open Excel" disabled={busy || file.opening} onClick={() => picker.current?.click()}>
          <Icon name="sheet" size={20} />
          <span className="open-excel-label">Open Excel</span>
        </button>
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
        {voice && !empty && <MicButton onText={heard} onStart={unlock} disabled={busy} />}
        {busy ? (
          <button type="button" className="btn btn-secondary" onClick={halt}>
            Stop
          </button>
        ) : (
          <button type="submit" className="btn btn-primary" disabled={!draft.trim()}>
            Send
          </button>
        )}
        {/* Its own row inside the message box, so it is always in view at the bottom. */}
        <ReplyLanguagePicker />
      </form>

      <p className="chat-foot muted small">
        Nila can make mistakes, so check anything important.
        {voice && (
          <>
            {" "}
            <button
              type="button"
              className="linkbtn"
              aria-pressed={speakOn}
              onClick={() => {
                if (speakOn) stopSpeaking();
                speakSetting.set(!speakOn);
              }}
            >
              {speakOn ? "Turn the voice off" : "Turn the voice on"}
            </button>{" "}
            <VoicePicker />
          </>
        )}
        {!empty && (
          <>
            {" "}
            <button type="button" className="linkbtn" onClick={() => { stopSpeaking(); newChat(); }}>
              Start a new chat
            </button>
          </>
        )}
      </p>
    </div>
  );
}

type PendingOne = Extract<Card, { kind: "pending" }>;

function Message({ m, last, busy, voice, onConfirm }: { m: UiMessage; last: boolean; busy: boolean; voice: boolean; onConfirm: (c: PendingOne) => void }) {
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
        (!writing ? (
          // The app's own words ("You have a new email…") aren't something to send on.
          <SpokenText text={m.text} voice={voice} share={m.from !== "app"} />
        ) : (
          // While it is still being written it is left alone, so half a sentence is never sent off to be translated.
          <p className="msg-text" translate="no">
            {m.text}
          </p>
        ))}
      {m.cards.map((c) => (c.kind === "approval" ? <ApprovalCard key={c.id} c={c} /> : c.kind === "file" ? <FileCard key={c.id} c={c} /> : c.kind === "allow" ? <AllowCard key={c.id} c={c} /> : <PendingCard key={c.id} c={c} busy={busy} onConfirm={onConfirm} />))}
      {m.error && (
        <p className="msg-error" role="alert">
          {m.error}
        </p>
      )}
      {m.stopped && !writing && <p className="muted small">Stopped.</p>}
    </div>
  );
}

/** Google's own page asks the question; it comes back to this chat afterwards. */
function AllowCard({ c }: { c: Extract<Card, { kind: "allow" }> }) {
  if (c.state === "done") {
    return (
      <div className="chat-card chat-card-done">
        <p className="chat-result">
          <Icon name="check" size={16} /> Allowed. Nila can send email for you now.
        </p>
      </div>
    );
  }
  return (
    <div className="chat-card">
      <p className="chat-card-title">
        <Icon name="mail" size={16} /> Let Nila send email for you
      </p>
      {c.state === "missed" && <p className="chat-warn small">Google came back without permission to send email. Press Allow again and tick every box.</p>}
      <p>Google asks you once. Keep every box ticked and press Continue. You come back here and I carry on.</p>
      <div className="btn-row">
        <a className="btn btn-primary" href={c.url}>
          Allow
        </a>
      </div>
      <p className="muted small">Every email is still shown to you first, and goes only when you say so.</p>
    </div>
  );
}

function FileCard({ c }: { c: Extract<Card, { kind: "file" }> }) {
  /** A temporary address inside this browser. Null: the browser no longer has the file. */
  const [url, setUrl] = useState<string | null>("");
  const [pdf, setPdf] = useState<Blob | null>(null);
  useEffect(() => {
    let gone = false;
    let made = "";
    void getPdf(c.id).then((found) => {
      if (gone) return;
      if (found) made = URL.createObjectURL(found);
      setPdf(found);
      setUrl(made || null);
    });
    return () => {
      gone = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [c.id]);
  return (
    <div className="chat-card">
      <p className="chat-card-title">
        <Icon name="sheet" size={16} /> <span translate="no">{c.name}</span>
      </p>
      <p className="muted small">
        PDF, {c.pages} {c.pages === 1 ? "page" : "pages"}
      </p>
      {url === null ? (
        <p className="muted small">This PDF is no longer kept in this browser. Ask Nila to make it again.</p>
      ) : (
        url && (
          <div className="btn-row">
            <a className="btn btn-primary" href={url} target="_blank" rel="noopener">
              Open
            </a>
            <a className="btn btn-secondary" href={url} download={c.name}>
              Download
            </a>
            {pdf && <SharePdf pdf={pdf} name={c.name} />}
          </div>
        )
      )}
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

/** A new Google Meet: its link, and ways to pass it on. */
function MeetLink({ share }: { share: MeetShare }) {
  return (
    <>
      <p className="meet-link" translate="no">
        <a href={share.url} target="_blank" rel="noopener noreferrer">
          {share.url}
        </a>
      </p>
      <div className="btn-row">
        <WhatsAppLink text={meetInvite(share)} className="btn btn-primary btn-sm" />
        <CopyButton text={share.url} label="Copy link" />
        <a className="btn btn-secondary btn-sm" href={share.url} target="_blank" rel="noopener noreferrer">
          <Icon name="video" size={15} />
          Join
        </a>
      </div>
    </>
  );
}

function PendingCard({ c, busy, onConfirm }: { c: PendingOne; busy: boolean; onConfirm: (c: PendingOne) => void }) {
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
      {c.warnings?.map((w, i) => (
        <p key={i} className="chat-warn small">
          {w}
        </p>
      ))}

      {!settled && (
        <div className="btn-row">
          <button type="button" className="btn btn-primary" onClick={() => onConfirm(c)} disabled={c.state === "working" || (c.email && busy)}>
            {c.state === "working" ? "Working…" : c.email ? "Confirm and send" : "Confirm"}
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
      {c.state === "done" && c.share && <MeetLink share={c.share} />}
      {c.state === "declined" && <p className="muted small">{c.email ? "Not sent." : "Skipped. Nothing was changed."}</p>}
      {c.state === "failed" && (
        <p className="msg-error" role="alert">
          {c.message ?? "That didn't go through."}
        </p>
      )}
      {c.state === "open" && (
        <p className="muted small">{c.email && !c.warnings?.length ? "Not sent yet. Say \u201csend it\u201d or press Confirm." : "Nothing happens until you press Confirm."}</p>
      )}
    </div>
  );
}
