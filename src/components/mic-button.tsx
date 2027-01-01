"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { stopReading } from "@/components/read-aloud";

/** Sarvam takes at most 30 seconds in one go, so a longer question is recorded in parts and joined up. */
const PART_SECONDS = 28;
const MAX_SECONDS = 110;
/** After the owner has said something, this much quiet means they have finished. */
const QUIET_MS = 1800;
/** Nothing said at all: stop, and send nothing. */
const NOTHING_MS = 9000;
/** Chrome, Edge and Firefox record the first kind, Safari and iPhones the second. */
const TYPES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

/** Calls `onQuiet` once the speaker has finished (true) or never started (false). Returns the way to stop listening. */
function watchForQuiet(stream: MediaStream, onQuiet: (spoke: boolean) => void): () => void {
  let context: AudioContext;
  try {
    context = new AudioContext();
  } catch {
    return () => {}; // no way to tell: the owner presses the button to finish
  }
  void context.resume().catch(() => {});
  const analyser = context.createAnalyser();
  analyser.fftSize = 1024;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  let room = 0.01; // how loud the room is on its own; follows a fan or traffic
  let loud = 0;
  let spoke = false;
  let last = performance.now();
  const timer = window.setInterval(() => {
    if (context.state !== "running") return void (last = performance.now());
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const s of samples) sum += s * s;
    const level = Math.sqrt(sum / samples.length);
    const now = performance.now();
    if (level > Math.max(0.012, room * 2.5)) {
      loud++;
      if (loud >= 3) spoke = true; // a click or a cough is shorter
      last = now;
    } else {
      loud = 0;
      room = room * 0.95 + level * 0.05;
      if (now - last > (spoke ? QUIET_MS : NOTHING_MS)) onQuiet(spoke);
    }
  }, 60);
  return () => {
    window.clearInterval(timer);
    void context.close().catch(() => {});
  };
}

async function toWords(sound: Blob): Promise<string> {
  const res = await fetch("/api/listen", { method: "POST", headers: { "Content-Type": sound.type }, body: sound });
  const body = (await res.json().catch(() => ({}))) as { text?: string; message?: string };
  if (!res.ok || typeof body.text !== "string") throw new Error(body.message ?? "Couldn't write that down. Try again.");
  return body.text;
}

/**
 * Press once and speak. It stops by itself when the speaker goes quiet (or on a second press), and the words are
 * handed to `onText`. `onStart` runs inside the press. `big` is the round one on the empty chat.
 */
export default function MicButton({ onText, onStart, big = false, disabled = false }: { onText: (text: string) => void; onStart?: () => void; big?: boolean; disabled?: boolean }) {
  const [state, setState] = useState<"idle" | "asking" | "recording" | "writing">("idle");
  const [seconds, setSeconds] = useState(0);
  const [problem, setProblem] = useState("");
  const finish = useRef<((send: boolean) => void) | null>(null);
  const gone = useRef(false);

  // Let go of the microphone if the page is left, and don't send what was half said.
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      finish.current?.(false);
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
    onStart?.();
    setState("asking");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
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
    const parts: Promise<string>[] = [];
    let send = true;
    let current: MediaRecorder;

    /** Records one part. Its words are asked for as soon as it ends, while the next part is being spoken. */
    const record = () => {
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks: Blob[] = [];
      const words = new Promise<string>((resolve, reject) => {
        rec.ondataavailable = (e) => chunks.push(e.data);
        rec.onstop = () => {
          const sound = new Blob(chunks, { type: rec.mimeType || mimeType || "audio/webm" });
          if (!send || !sound.size) resolve("");
          else toWords(sound).then(resolve, reject);
        };
      });
      words.catch(() => {}); // looked at when everything has been said
      parts.push(words);
      rec.start();
      current = rec;
    };

    const clock = window.setInterval(() => setSeconds((n) => n + 1), 1000); // what the button shows
    const nextPart = window.setInterval(() => {
      const ended = current;
      record();
      ended.stop();
    }, PART_SECONDS * 1000);
    const limit = window.setTimeout(() => finish.current?.(true), MAX_SECONDS * 1000);
    const stopWatching = watchForQuiet(stream, (spoke) => {
      finish.current?.(spoke);
      if (!spoke) setProblem("I didn't hear anything. Press the microphone and try again.");
    });

    finish.current = (wanted) => {
      finish.current = null;
      send = wanted;
      window.clearInterval(clock);
      window.clearInterval(nextPart);
      window.clearTimeout(limit);
      stopWatching();
      if (current.state !== "inactive") current.stop();
      release();
      if (!gone.current) {
        if (wanted) void write(parts);
        else setState("idle");
      }
    };
    setSeconds(0);
    setState("recording");
    record();
  }

  async function write(parts: Promise<string>[]) {
    setState("writing");
    try {
      const text = (await Promise.all(parts)).filter(Boolean).join(" ").trim();
      if (!text) throw new Error("I didn't hear any words. Try again, a little closer to the microphone.");
      if (!gone.current) onText(text);
    } catch (e) {
      if (!gone.current) setProblem(e instanceof Error ? e.message : "Couldn't write that down. Try again.");
    }
    if (!gone.current) setState("idle");
  }

  const recording = state === "recording";
  const label = recording ? "Finish speaking" : state === "writing" ? "Writing down what you said" : "Speak to Nila";
  const note = problem || (recording ? "Listening… just stop talking when you're done." : state === "writing" ? "One moment…" : "");

  return (
    <span className={big ? "mic mic-big" : "mic"}>
      {(note || big) && (
        <span className="mic-note" role={problem ? "alert" : "status"}>
          {note || "Press and speak"}
        </span>
      )}
      <button
        type="button"
        className={`btn ${big ? "btn-primary" : "btn-ghost"} mic-btn${recording ? " on" : ""}`}
        aria-label={label}
        title={label}
        disabled={disabled || state === "asking" || state === "writing"}
        onClick={recording ? () => finish.current?.(true) : () => void start()}
      >
        {state === "writing" ? <span className="spinner" aria-hidden="true" /> : <Icon name={recording ? "stop" : "mic"} size={big ? 40 : 20} />}
        {recording && !big && (
          <span translate="no">
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
          </span>
        )}
      </button>
    </span>
  );
}
