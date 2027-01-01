import { redirect } from "next/navigation";
import { BrandMark } from "@/components/brand-mark";
import { Icon, type IconName } from "@/components/icons";
import { Callout } from "@/components/ui";
import { authConfigProblems, getSession } from "@/lib/auth";
import { sanitizeNext } from "@/lib/session";

export const dynamic = "force-dynamic";

// Fixed messages keyed by a short code. Nothing from the URL is ever printed on the page.
const MESSAGES: Record<string, { text: string; help?: string }> = {
  denied: { text: "Google sign-in was cancelled. Nothing was changed." },
  expired: { text: "That sign-in took too long, or was started in another tab. Please try again." },
  state: { text: "The sign-in security check didn't pass. Please try again." },
  exchange: { text: "Google didn't confirm who you are. Please try again." },
  not_allowed: {
    text: "That Google account isn't on this site's list of people who can sign in.",
    help: "Sign in with the Google account you were given. If you should have access, ask whoever set up this site to add your address. (They add it to the ALLOWED_EMAILS setting. The address that was turned away is written in the site's log.)",
  },
  wrong_account: {
    text: "You approved access with a different Google account than the one you're signed in with. Please use the same account for both.",
  },
  signin_required: { text: "Sign in first, then connect Google." },
  config: { text: "Sign-in isn't fully set up yet. Whoever set up this site needs to finish it." },
};

/** What the site does, shown beside the sign-in box on wide screens and in a short banner above it on phones. */
const PITCH: { icon: IconName; text: string }[] = [
  { icon: "calendar", text: "Today's schedule, with a one-tap Join for video calls" },
  { icon: "mail", text: "The emails that are waiting on your answer" },
  { icon: "list", text: "Tasks and follow-ups from your own sheet" },
  { icon: "sparkle", text: "Nila, an AI assistant that looks things up and lines up changes for your OK" },
];

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const next = sanitizeNext(typeof params.next === "string" ? params.next : undefined);

  if (await getSession()) redirect(next);

  const problems = authConfigProblems();
  const error = typeof params.error === "string" ? MESSAGES[params.error] : undefined;

  return (
    <main className="auth-split">
      <section className="auth-brand">
        {/* A moon and its reflection on the river: Nila means moonlight, and is Kerala's river. */}
        <div className="auth-scene" aria-hidden="true">
          <span className="auth-moon" />
          <svg className="auth-river" viewBox="0 0 292 200">
            <path d="M84 14h124M104 42h92M76 70h110M118 98h72M92 126h84M126 154h48M112 182h40" />
          </svg>
        </div>
        <div className="brand">
          <BrandMark />
          <span>
            DesGro <span className="brand-sub">Daily</span>
          </span>
        </div>
        <div className="auth-pitch">
          <p className="auth-headline">Your day, in one place.</p>
          <ul className="auth-points">
            {PITCH.map((x) => (
              <li key={x.text}>
                <span className="auth-point-icon" aria-hidden="true">
                  <Icon name={x.icon} size={17} />
                </span>
                {x.text}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="auth-panel">
        <div className="auth-card">
          <h1>Welcome back</h1>
          <p className="lead">Sign in to see your day.</p>

          {error && (
            <Callout tone="bad" title="Couldn't sign you in">
              {error.text}
              {error.help && (
                <details className="more">
                  <summary>How do I fix this?</summary>
                  <p>{error.help}</p>
                </details>
              )}
            </Callout>
          )}

          {problems.length > 0 ? (
            <Callout tone="warn" title="Sign-in isn't set up yet">
              Whoever set up this site needs to add these settings (in the <code>.env.local</code> file, or the hosting settings), then
              refresh this page:
              <ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>
                {problems.map((p) => (
                  <li key={p} style={{ marginTop: 6 }}>
                    {p}
                  </li>
                ))}
              </ul>
            </Callout>
          ) : (
            <a className="google-btn" href={`/api/auth/google?next=${encodeURIComponent(next)}`} style={{ marginTop: error ? 16 : 0 }}>
              <GoogleG />
              Continue with Google
            </a>
          )}

          <p className="fine">
            Signing in only shares your name and email. It doesn&apos;t give this app access to your mail, calendar or
            sheets.
          </p>
        </div>
      </section>
    </main>
  );
}

function GoogleG() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}
