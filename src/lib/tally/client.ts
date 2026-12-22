import { TallyError } from "./errors";
import type { TallyConnection } from "./types";
import { cleanTallyXml, findFirst, parseXml, textOf, type XNode } from "./xml";

/**
 * Talks to Tally over HTTP. Tally has no accounts or keys of its own: it listens on a port (9000 by default) and
 * answers XML. Reaching it from the internet means a tunnel or gateway in front of it, and that is what the
 * optional key is for. This file only ever sends read-only Export requests (see requests.ts).
 */

export const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_ANSWER_BYTES = 12 * 1024 * 1024;

const BAD_ADDRESS_HELP =
  "That address doesn't look right. It should look like https://tally.example.com, or http://192.168.1.20:9000 for a computer on the same network.";

/** Checks an address typed into Setup. Returns it cleaned up, or says what's wrong with it. */
export function checkTallyUrl(raw: string): URL {
  const text = raw.trim();
  if (!text) throw new TallyError("bad_address", "Type the address where Tally answers.");
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
  } catch {
    throw new TallyError("bad_address", BAD_ADDRESS_HELP);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new TallyError("bad_address", BAD_ADDRESS_HELP);
  if (url.username || url.password) {
    throw new TallyError("bad_address", "Don't put a username or password in the address. Use the key box instead.");
  }
  const host = url.hostname.toLowerCase();
  // The addresses cloud providers use to hand out their own credentials are never a Tally server.
  if (host === "metadata.google.internal" || host.startsWith("169.254.") || host === "[fd00:ec2::254]") {
    throw new TallyError("bad_address", BAD_ADDRESS_HELP);
  }
  return url;
}

/** A key goes into an HTTP header, so it can't contain line breaks or other control characters. */
export function cleanTallyKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim();
  if (!key || key.length > 600) return null;
  for (let i = 0; i < key.length; i++) if (key.charCodeAt(i) < 0x20 || key.charCodeAt(i) === 0x7f) return null;
  return key;
}

export function cleanKeyHeader(raw: unknown): string {
  return typeof raw === "string" && /^[A-Za-z0-9-]{1,60}$/.test(raw.trim()) ? raw.trim() : "Authorization";
}

/** Tally answers in UTF-8 or UTF-16 depending on version and settings, so look at the first bytes. */
export function decodeAnswer(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  // UTF-16 without a marker: plain text characters alternate with zero bytes.
  if (bytes.length >= 4 && bytes[1] === 0 && bytes[3] === 0 && bytes[0] !== 0) return new TextDecoder("utf-16le").decode(bytes);
  return new TextDecoder("utf-8").decode(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes);
}

export async function readCapped(res: Response, max: number = MAX_ANSWER_BYTES): Promise<Uint8Array> {
  const tooBig = () => new TallyError("too_big", "Tally's answer was too large to read. Ask for something narrower.");
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) throw tooBig();
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel().catch(() => {});
      throw tooBig();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** What Tally says when it can't do something, turned into a sentence the owner can act on. */
function tallyProblem(message: string, company: string | undefined): TallyError {
  const text = message.replace(/\s+/g, " ").trim().slice(0, 300);
  if (/company/i.test(text) && /(could not|cannot|can't|not found|unknown|no such|not open|not loaded)/i.test(text)) {
    return new TallyError(
      "company_missing",
      `TallyPrime doesn't have ${company ? `a company called "${company}"` : "that company"} open. Open it in TallyPrime, or correct its name in Setup.`
    );
  }
  return new TallyError("tally_error", `Tally reported a problem: ${text || "it gave no reason"}.`);
}

/** Sends one request to Tally and returns the <ENVELOPE> of its answer. */
export async function tallyExport(
  conn: Pick<TallyConnection, "url" | "key" | "keyHeader">,
  xml: string,
  opts: { timeoutMs?: number; company?: string } = {}
): Promise<XNode> {
  const url = checkTallyUrl(conn.url);
  const headers: Record<string, string> = { "Content-Type": "text/xml; charset=utf-8", Accept: "text/xml, application/xml" };
  if (conn.key) {
    headers[conn.keyHeader] = conn.keyHeader.toLowerCase() === "authorization" ? `Bearer ${conn.key}` : conn.key;
  }

  let status: number;
  let text: string;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: xml,
      redirect: "manual", // the key must never follow a redirect to some other address
      signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    });
    status = res.status;
    text = status >= 200 && status < 300 ? decodeAnswer(await readCapped(res)) : "";
    if (status < 200 || status >= 300) await res.body?.cancel().catch(() => {});
  } catch (e) {
    if (e instanceof TallyError) throw e;
    const name = e instanceof Error ? e.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new TallyError(
        "timeout",
        "Tally took too long to answer. Check that TallyPrime is open and not busy, and that the connection to it is running."
      );
    }
    throw new TallyError(
      "unreachable",
      `Couldn't reach Tally at ${url.host}. Check the address, that TallyPrime is open with its company loaded, and that the tunnel or gateway in front of it is running.`
    );
  }

  if (status >= 300 && status < 400) {
    throw new TallyError("bad_address", "That address sends visitors somewhere else. Use the final address instead (often the https:// one).");
  }
  if (status === 401 || status === 403) {
    throw new TallyError("refused", "The gateway in front of Tally refused the key. Check the key, and the header name under More options.");
  }
  if (status === 404) {
    throw new TallyError("gateway", "That address answered \"not found\". Check the whole address, including anything after the port or domain.");
  }
  if (status < 200 || status >= 300) {
    throw new TallyError(
      "gateway",
      `The address answered with an error (${status}). That usually means TallyPrime isn't open, or its company isn't loaded, on the computer behind it.`
    );
  }

  const doc = parseXml(cleanTallyXml(text));
  const envelope = findFirst(doc, "ENVELOPE");
  if (!envelope) {
    const plain = findFirst(doc, "RESPONSE");
    if (plain) throw tallyProblem(textOf(plain), opts.company);
    throw new TallyError(
      "not_tally",
      "That address answered, but not like Tally does (it didn't send Tally's data format). Check the address, and that Tally's HTTP server is switched on."
    );
  }
  const lineError = findFirst(envelope, "LINEERROR");
  if (lineError) throw tallyProblem(textOf(lineError), opts.company);
  return envelope;
}
