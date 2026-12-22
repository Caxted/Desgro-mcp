/** One request to Sarvam AI. Server only: the key must never reach the browser. */

export class SarvamError extends Error {
  /** Sarvam's HTTP status (0 if it gave none) and what it said, for the server log. */
  status: number;
  detail: string;
  constructor(message: string, status = 0, detail = "") {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

export function sarvamProblem(status: number): string {
  if (status === 401 || status === 403) return "Sarvam didn't accept the API key. Replace it in Setup.";
  if (status === 402) return "The Sarvam account is out of credits.";
  if (status === 429) return "Too many requests to Sarvam at once. Try again in a minute.";
  return "Sarvam couldn't do that just now. Try again.";
}

export async function sarvamPost(
  path: string,
  body: object | FormData,
  apiKey: string,
  fetchImpl: typeof fetch = fetch
): Promise<unknown> {
  const upload = body instanceof FormData; // fetch writes the Content-Type for an upload itself
  let res: Response;
  try {
    res = await fetchImpl(`https://api.sarvam.ai${path}`, {
      method: "POST",
      headers: { "api-subscription-key": apiKey, ...(upload ? {} : { "Content-Type": "application/json" }) },
      body: upload ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new SarvamError("Couldn't reach Sarvam. Try again.");
  }
  if (!res.ok) throw new SarvamError(sarvamProblem(res.status), res.status, (await res.text().catch(() => "")).slice(0, 300));
  return res.json().catch(() => null);
}
