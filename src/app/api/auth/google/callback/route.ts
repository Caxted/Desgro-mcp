import { NextRequest, NextResponse } from "next/server";
import { groupStatus } from "@/lib/scopes";
import { forgetGoogleConnection, getOAuthClient } from "@/lib/google";
import { canSaveConnection, saveRefreshToken } from "@/lib/settings";
import { connectedPageHtml } from "@/lib/connected-page";
import {
  allowedEmails,
  appUrl,
  authConfigProblems,
  cookieOptions,
  sessionFromRequest,
  sessionSecret,
  startSession,
} from "@/lib/auth";
import {
  OAUTH_TX_COOKIE,
  isEmailAllowed,
  safeEqual,
  sanitizeNext,
  verifyToken,
  type OAuthTxData,
} from "@/lib/session";

export const dynamic = "force-dynamic";

const clearTx = (res: NextResponse) => {
  res.cookies.set(OAUTH_TX_COOKIE, "", cookieOptions(0, "/api/auth/google"));
  return res;
};

/** Every failure goes back to /login with a short code. Nothing from the request is echoed into the page. */
const fail = (code: string) => clearTx(NextResponse.redirect(appUrl(`/login?error=${code}`)));

/**
 * Google sends the browser back here with ?code=...&state=...
 * Order matters: prove this is the attempt WE started (state + signed cookie),
 * only then spend the code, then verify who Google says signed in, and only
 * then check whether that person is allowed.
 */
export async function GET(req: NextRequest) {
  const secret = sessionSecret();
  if (!secret || authConfigProblems().length > 0) return fail("config");

  const tx = verifyToken<OAuthTxData>("oauth-tx", req.cookies.get(OAUTH_TX_COOKIE)?.value, secret);
  if (!tx) return fail("expired");

  const params = req.nextUrl.searchParams;
  if (!safeEqual(params.get("state") ?? "", tx.state)) return fail("state");
  if (params.get("error")) return fail("denied"); // e.g. the user clicked Cancel
  const code = params.get("code");
  if (!code) return fail("exchange");

  const client = getOAuthClient();
  let tokens;
  let payload;
  try {
    ({ tokens } = await client.getToken({ code, codeVerifier: tx.verifier }));
    if (!tokens.id_token) throw new Error("Google returned no id_token");
    const ticket = await client.verifyIdToken({
      idToken: tokens.id_token,
      audience: process.env.GOOGLE_CLIENT_ID,
    });
    payload = ticket.getPayload();
  } catch (e) {
    console.error("[auth] Google sign-in failed:", e instanceof Error ? e.message : "unknown error");
    return fail("exchange");
  }

  if (!payload?.sub || !payload.email || payload.email_verified !== true) return fail("exchange");

  if (!isEmailAllowed(payload.email, allowedEmails())) {
    // Printed to the server log (your terminal), not shown on a public page.
    console.warn(`[auth] Sign-in rejected: ${payload.email} is not in ALLOWED_EMAILS.`);
    return fail("not_allowed");
  }

  const user = { sub: payload.sub, email: payload.email, name: payload.name || payload.email };

  // ---- plain sign-in ----
  if (tx.mode === "login") {
    const res = NextResponse.redirect(appUrl(sanitizeNext(tx.next)));
    startSession(res, user);
    return clearTx(res);
  }

  // ---- "Connect Google": owner only, and it must be the SAME account that is signed in ----
  const current = sessionFromRequest(req);
  if (!current) return fail("signin_required");
  if (current.email.toLowerCase() !== payload.email.toLowerCase()) return fail("wrong_account");

  // Normal case: save the connection ourselves, then go back to Setup. Nobody has to copy anything.
  if (tokens.refresh_token && canSaveConnection()) {
    try {
      await saveRefreshToken(tokens.refresh_token);
      forgetGoogleConnection();
      const canSend = groupStatus((tokens.scope ?? "").split(" ")).some((g) => g.id === "gmail_drafts" && g.granted);
      return clearTx(NextResponse.redirect(appUrl(sanitizeNext(tx.next) === "/chat" ? `/chat?allowed=${canSend ? "yes" : "no"}` : "/setup?connected=1")));
    } catch (e) {
      console.error("[setup] Couldn't save the Google connection:", e instanceof Error ? e.message : "unknown error");
      return clearTx(NextResponse.redirect(appUrl("/setup?connected=failed")));
    }
  }

  // Fallback for a server with nowhere to save it: show the code once, to be added to its settings by hand.
  return clearTx(connectedPage(tokens.refresh_token ?? null, tokens.scope ?? ""));
}

function connectedPage(refreshToken: string | null, grantedScope: string): NextResponse {
  return new NextResponse(connectedPageHtml(refreshToken, grantedScope), {
    status: 200,
    // no-store: this page contains the refresh token, so it must never be cached anywhere.
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}
