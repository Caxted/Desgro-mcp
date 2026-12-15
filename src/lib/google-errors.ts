/**
 * Turns the many shapes of "Google said no" into one error with a plain-English
 * message, so the dashboard and the MCP tools can tell you exactly what to do
 * (reconnect, enable an API, ...) instead of showing a raw 403 body.
 */

export type ConnectionErrorCode =
  | "not_connected" // Google hasn't been connected yet
  | "expired" // token revoked/expired (Google "Testing" apps expire tokens after 7 days)
  | "scope_missing" // connected, but this feature's permission was never granted
  | "api_disabled" // the API isn't switched on in the Google Cloud project
  | "other";

export class GoogleConnectionError extends Error {
  code: ConnectionErrorCode;
  /** HTTP status Google answered with, when there was one. 4xx means Google refused, so nothing was written. */
  status?: number;
  constructor(code: ConnectionErrorCode, message: string, status?: number) {
    super(message);
    this.name = "GoogleConnectionError";
    this.code = code;
    this.status = status;
  }
}

type ErrorLike = {
  message?: unknown;
  code?: unknown;
  status?: unknown;
  response?: { status?: unknown; data?: unknown };
};

export function toConnectionError(e: unknown, service: string): GoogleConnectionError {
  if (e instanceof GoogleConnectionError) return e;

  const err = (e ?? {}) as ErrorLike;
  const message = typeof err.message === "string" ? err.message : String(e);
  const status = Number(err.response?.status ?? err.status ?? err.code) || 0;
  const data = (err.response?.data ?? {}) as {
    error?: string | { message?: string; status?: string; errors?: { reason?: string }[] };
    error_description?: string;
  };
  const detail = typeof data.error === "object" && data.error ? data.error : undefined;
  const reasons = (detail?.errors ?? []).map((x) => x.reason ?? "").join(" ");
  const haystack = [message, detail?.message, reasons, detail?.status, data.error_description]
    .filter((x): x is string => typeof x === "string")
    .join(" ");
  const http = status || undefined;

  if (/Google is not connected yet|GOOGLE_REFRESH_TOKEN is not set/i.test(message)) {
    return new GoogleConnectionError(
      "not_connected",
      `${service} isn't connected yet. Open Setup and press "Connect Google".`,
      http
    );
  }
  if (/invalid_grant/i.test(haystack) || status === 401) {
    return new GoogleConnectionError(
      "expired",
      `The Google connection expired or was revoked. Open Setup and press "Reconnect Google".`,
      http
    );
  }
  if (/has not been used in project|is disabled|SERVICE_DISABLED|accessNotConfigured/i.test(haystack)) {
    const url = haystack.match(/https:\/\/console\.(?:developers|cloud)\.google\.com\/[^\s"')]+/)?.[0];
    return new GoogleConnectionError(
      "api_disabled",
      `The ${service} API is switched off in your Google Cloud project.` +
        (url ? ` Enable it here, wait a minute, then retry: ${url}` : " Enable it under APIs & Services > Library, then retry."),
      http
    );
  }
  if (/insufficientPermissions|insufficient authentication scopes|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(haystack)) {
    return new GoogleConnectionError(
      "scope_missing",
      `${service} access hasn't been granted yet. Open Setup and press "Reconnect Google" to approve it.`,
      http
    );
  }
  return new GoogleConnectionError("other", `${service} request failed: ${message.slice(0, 300)}`, http);
}
