import { GoogleConnectionError, toConnectionError } from "@/lib/google-errors";
import { ProposalError, StaleError } from "@/lib/edits/errors";

/** The HTTP status in a Google client error, or 0 if it has none (a network failure, say). */
export function httpStatus(e: unknown): number {
  const x = (e ?? {}) as { code?: unknown; status?: unknown; response?: { status?: unknown } };
  return Number(x.response?.status ?? x.status ?? x.code) || 0;
}

/**
 * Runs a Google call. Every failure leaves as either our own plain "no" (ProposalError / StaleError,
 * passed through untouched) or a GoogleConnectionError with a message someone can act on.
 */
export async function guarded<T>(service: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ProposalError || e instanceof StaleError || e instanceof GoogleConnectionError) throw e;
    throw toConnectionError(e, service);
  }
}
