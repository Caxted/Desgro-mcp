import { NextRequest, NextResponse } from "next/server";
import { Auth } from "googleapis";
import { getOAuthClient } from "@/lib/google";
import { LOGIN_SCOPES, connectScopes } from "@/lib/scopes";
import { appUrl, authConfigProblems, cookieOptions, sessionFromRequest, sessionSecret } from "@/lib/auth";
import {
  OAUTH_TX_COOKIE,
  OAUTH_TX_MAX_AGE_S,
  newPkce,
  newState,
  sanitizeNext,
  signToken,
  type OAuthTxData,
} from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Starts a Google OAuth round trip. Two modes share one callback URL, so nothing
 * needs changing in Google Cloud Console:
 *
 *  - login   (default)     "Sign in with Google": identity only (name + email).
 *  - connect (owner only)  Grants this app Sheets / Calendar / Gmail access and
 *                          yields the refresh token to store as GOOGLE_REFRESH_TOKEN.
 *
 * The handshake is protected with a random `state` (checked on return, so a
 * forged callback can't sign you in) and PKCE (so an intercepted code is useless).
 * Both live in a short-lived signed cookie, not in the URL.
 */
export async function GET(req: NextRequest) {
  const secret = sessionSecret();
  if (!secret || authConfigProblems().length > 0) {
    return NextResponse.redirect(appUrl("/login?error=config"));
  }

  const mode: OAuthTxData["mode"] = req.nextUrl.searchParams.get("mode") === "connect" ? "connect" : "login";
  const next = sanitizeNext(req.nextUrl.searchParams.get("next"));
  // Optional permission groups (e.g. "drafts") are only requested when the owner explicitly picks them.
  // Unknown values are ignored by connectScopes(), so nothing from the URL ever becomes a scope by itself.
  const extras = (req.nextUrl.searchParams.get("extras") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 5);

  // Connecting grants access to the owner's data, so you must already be signed in.
  if (mode === "connect" && !sessionFromRequest(req)) {
    return NextResponse.redirect(appUrl(`/login?error=signin_required&next=${encodeURIComponent("/setup")}`));
  }

  const state = newState();
  const { verifier, challenge } = newPkce();

  const url = getOAuthClient().generateAuthUrl({
    scope: mode === "connect" ? connectScopes(extras) : LOGIN_SCOPES,
    state,
    code_challenge: challenge,
    code_challenge_method: Auth.CodeChallengeMethod.S256,
    ...(mode === "connect"
      ? {
          access_type: "offline", // required to get a refresh_token
          prompt: "consent", // always show consent so a refresh_token is always issued
          include_granted_scopes: true, // keep earlier grants when a later phase adds scopes
        }
      : { prompt: "select_account" }),
  });

  const res = NextResponse.redirect(url);
  const tx: OAuthTxData = { state, verifier, mode, next };
  res.cookies.set(
    OAUTH_TX_COOKIE,
    signToken("oauth-tx", tx, secret, OAUTH_TX_MAX_AGE_S),
    cookieOptions(OAUTH_TX_MAX_AGE_S, "/api/auth/google")
  );
  return res;
}
