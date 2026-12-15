/**
 * This app's own web address, taken from configuration (the same place sign-in gets it from),
 * never from a request header that a caller could fake. Kept free of Next.js imports so the
 * MCP server can use it too.
 */
export function appOrigin(redirectUri: string | undefined = process.env.GOOGLE_REDIRECT_URI): string {
  try {
    return new URL(redirectUri || "http://localhost:3000").origin;
  } catch {
    return "http://localhost:3000";
  }
}

/** The page where the owner reviews and approves one proposed change. */
export function approvalUrl(token: string, origin: string = appOrigin()): string {
  return `${origin}/approve?t=${encodeURIComponent(token)}`;
}
