/**
 * Says an answer aloud while it is still being written: each finished sentence is turned into sound straight
 * away, and the next one is fetched while the current one plays. Browser only.
 */
import { SILENCE, claimSpeech } from "@/components/read-aloud";
import { getReplyLanguage } from "@/components/reply-language";
import { getVoice } from "@/components/voice-choice";
import { latinVoice } from "@/lib/chat/reply-language";
import { forSpeech, nextPiece } from "@/lib/chat/spoken";
import { scriptLanguage } from "@/lib/sarvam/languages";

/** Speech is charged by the letter, so a very long answer is only read this far. "Read aloud" can read it again. */
const MAX_CHARS = 4000;
const AHEAD = 2;

type State = { speaking: boolean; problem: string };
const QUIET: State = { speaking: false, problem: "" };
let state = QUIET;
const listeners = new Set<() => void>();
function set(next: State) {
  if (next.speaking === state.speaking && next.problem === state.problem) return;
  state = next;
  listeners.forEach((l) => l());
}
export const speakerStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  get: () => state,
  getServer: () => QUIET,
};

/** One element for the whole visit: once a press has unlocked it, phones let it play later without another press. */
let audio: HTMLAudioElement | null = null;
/** The answer being said. Replaced or cleared, everything still under way for the old one gives up. */
let job: { text: string; from: number; finished: boolean; queue: Promise<string[]>[]; playing: boolean; abort: AbortController } | null = null;

/** Call this inside a press (mic, Send), before the answer exists. */
export function unlockSpeech() {
  audio ??= new Audio();
  if (job) return;
  audio.src = SILENCE;
  void audio.play().catch(() => {});
}

export function stopSpeaking() {
  job?.abort.abort();
  job = null;
  audio?.pause();
  set(QUIET);
}

export function startSpeaking() {
  stopSpeaking();
  claimSpeech(stopSpeaking);
  job = { text: "", from: 0, finished: false, queue: [], playing: false, abort: new AbortController() };
}

/** The whole answer so far. Does nothing unless startSpeaking was called for it. */
export function feedSpeech(text: string, finished: boolean) {
  if (!job) return;
  job.text = text.slice(0, MAX_CHARS);
  job.finished = finished || text.length > MAX_CHARS;
  fill();
}

async function fetchSound(piece: string, language: string, signal: AbortSignal): Promise<string[]> {
  const res = await fetch("/api/speak", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: piece, language, voice: getVoice(), latin: latinVoice(getReplyLanguage()) }),
    signal,
  });
  const body = (await res.json().catch(() => ({}))) as { audio?: string[]; message?: string };
  if (!res.ok || !Array.isArray(body.audio)) throw new Error(body.message ?? "Couldn't read that aloud.");
  return body.audio;
}

function fill() {
  const j = job;
  if (!j) return;
  while (j.queue.length < AHEAD) {
    const next = nextPiece(j.text, j.from, j.finished);
    if (!next) break;
    j.from = next.end;
    const words = forSpeech(next.piece);
    if (!/[\p{L}\p{N}]/u.test(words)) continue;
    const sound = fetchSound(words, scriptLanguage(j.text), j.abort.signal);
    sound.catch(() => {}); // handled when its turn comes
    j.queue.push(sound);
  }
  if (j.queue.length && !j.playing) void play(j);
  else if (!j.queue.length && !j.playing && j.finished) stopSpeaking();
}

async function play(j: NonNullable<typeof job>) {
  j.playing = true;
  set({ speaking: true, problem: "" });
  const player = (audio ??= new Audio());
  try {
    while (job === j && j.queue.length) {
      const pieces = await j.queue[0];
      for (const piece of pieces) {
        if (job !== j) return;
        await new Promise<void>((resolve, reject) => {
          player.onended = () => resolve();
          player.onerror = () => reject(new Error("This browser couldn't play the sound."));
          j.abort.signal.addEventListener("abort", () => resolve(), { once: true });
          player.src = `data:audio/mpeg;base64,${piece}`;
          player.play().catch(reject);
        });
      }
      if (job !== j) return;
      j.queue.shift();
      fill();
    }
  } catch (e) {
    if (job !== j) return;
    stopSpeaking();
    const blocked = e instanceof DOMException && e.name === "NotAllowedError";
    set({ speaking: false, problem: blocked ? 'Your browser blocked the sound. Press "Read aloud" under the answer.' : e instanceof Error ? e.message : "Couldn't read that aloud." });
    return;
  }
  if (job !== j) return;
  j.playing = false;
  set(QUIET);
  if (j.finished && j.from >= j.text.length) job = null;
}
