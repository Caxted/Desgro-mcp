"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { stopReading } from "@/components/read-aloud";

/** Sarvam takes at most 30 seconds in one go, so recording stops by itself just before that. */
const MAX_SECONDS = 29;
/** Chrome, Edge and Firefox record the first kind, Safari and iPhones the second. */
const TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

/** Press, speak, press again: the words are handed to `onText`. This button never sends anything to the assistant. */
export default function MicButton({ onText }: { onText: (text: string) => void }) {
  const [state, setState] = useState<"idle" | "asking" | "recording" | "writing">("idle");
  const [seconds, setSeconds] = useState(0);
  const [problem, setProblem] = useState("");
  const recorder = useRef<MediaRecorder | null>(null);
  const gone = useRef(false);

  // Let go of the microphone if the page is left, and don't send what was half said.
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      recorder.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (!problem) return;
    const timer = window.setTimeout(() => setProblem(""), 9000);
    return () => window.clearTimeout(timer);
  }, [problem]);

  async function start() {
    setProblem("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setProblem("This browser can't record sound here.");
      return;
    }
    stopReading(); // or the microphone would hear the app talking
    setState("asking");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      setState("idle");
      setProblem(
        e instanceof DOMException && e.name === "NotAllowedError"
          ? "The microphone is blocked. Allow it for this site in your browser, then try again."
          : "Couldn't use the microphone. Check that one is connected."
      );
      return;
    }
    const release = () => stream.getTracks().forEach((t) => t.stop());
    if (gone.current) return release();

    const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    const clock = window.setInterval(() => setSeconds((n) => n + 1), 1000); // what the button shows
    const limit = window.setTimeout(() => rec.state === "recording" && rec.stop(), MAX_SECONDS * 1000);
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.onstop = () => {
      window.clearInterval(clock);
      window.clearTimeout(limit);
      release();
      recorder.current = null;
      if (!gone.current) void write(new Blob(chunks, { type: rec.mimeType || mimeType || "audio/webm" }));
    };
    recorder.current = rec;
    setSeconds(0);
    setState("recording");
    rec.start();
  }

  async function write(sound: Blob) {
    setState("writing");
    try {
      const res = await fetch("/api/listen", { method: "POST", headers: { "Content-Type": sound.type }, body: sound });
      const body = (await res.json().catch(() => ({}))) as { text?: string; message?: string };
      if (!res.ok || typeof body.text !== "string") throw new Error(body.message ?? "Couldn't write that down. Try again.");
      if (!body.text) throw new Error("I didn't hear any words. Try again, a little closer to the microphone.");
      if (!gone.current) onText(body.text);
    } catch (e) {
      if (!gone.current) setProblem(e instanceof Error ? e.message : "Couldn't write that down. Try again.");
    }
    if (!gone.current) setState("idle");
  }

  const recording = state === "recording";
  const label = recording ? "Stop recording" : state === "writing" ? "Writing down what you said" : "Speak your question";

  return (
    <span className="mic">
      {(problem || recording || state === "writing") && (
        <span className="mic-note" role={problem ? "alert" : "status"}>
          {problem || (recording ? "Listening… press again when you're done." : "Writing it down…")}
        </span>
      )}
      <button
        type="button"
        className={recording ? "btn btn-ghost mic-btn on" : "btn btn-ghost mic-btn"}
        aria-label={label}
        title={label}
        disabled={state === "asking" || state === "writing"}
        onClick={recording ? () => recorder.current?.stop() : () => void start()}
      >
        {state === "writing" ? <span className="spinner" aria-hidden="true" /> : <Icon name={recording ? "stop" : "mic"} size={20} />}
        {recording && <span translate="no">0:{String(seconds).padStart(2, "0")}</span>}
      </button>
    </span>
  );
}
