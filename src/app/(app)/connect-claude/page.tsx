import { Callout, Card, LinkButton } from "@/components/ui";
import { requireSession } from "@/lib/auth";
import { AUTHORIZE_FIELDS, claudeConnection, readAuthorizeRequest } from "@/lib/claude/oauth";
import { canSaveConnection } from "@/lib/settings";
import { answerClaude } from "./actions";

export const dynamic = "force-dynamic";

/** Claude sends the owner here to ask for permission. Opening the page does nothing; only the Allow button does. */
export default async function ConnectClaudePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const query = new URLSearchParams(AUTHORIZE_FIELDS.flatMap((f) => (typeof params[f] === "string" ? [[f, params[f] as string]] : [])));
  const session = await requireSession(`/connect-claude?${query}`);
  const request = readAuthorizeRequest((name) => params[name]);
  const ready = canSaveConnection();

  if (!request || !ready) {
    return (
      <div className="page page-narrow">
        <header className="page-head">
          <h1>Connect Claude</h1>
        </header>
        <Callout tone="warn" title={request ? "This site can't keep a connection yet" : "This page opens from Claude"}>
          {request
            ? "Whoever set up this site needs to switch on storage first. See the note at the top of Setup."
            : "Start in Claude: add this site as a connector and press Connect. The steps are in Setup."}
        </Callout>
        <div className="btn-row">
          <LinkButton href="/setup#claude" variant="secondary">
            Open Setup
          </LinkButton>
        </div>
      </div>
    );
  }

  const already = await claudeConnection();
  return (
    <div className="page page-narrow">
      <header className="page-head page-head-stack">
        <h1>Let Claude read your business?</h1>
        <p className="sub">
          You are signed in here as {session.email}. The answer goes to <strong>{new URL(request.redirect).hostname}</strong>.
        </p>
      </header>
      <Card title="What Claude will be able to do" icon="plug">
        <p>
          <strong>Read:</strong> your calendar, your email, your clients, tasks and follow-ups, your Google Sheets, your past meetings if you
          allowed that, and your Tally accounts.
        </p>
        <p>
          <strong>Not do:</strong> add, change, delete or send anything.
        </p>
        <p className="muted small">
          What Claude reads goes into your chats in the Claude account you are connecting. You can disconnect at any time in Setup, and it ends
          by itself after 90 days.
        </p>
        <Callout tone="warn" title="Only allow this if you started it">
          If you didn&apos;t just press Connect in your own Claude account, press Don&apos;t allow.
        </Callout>
        {already && <p className="muted small">Claude is already connected. Allowing this replaces that connection.</p>}
        <form action={answerClaude}>
          {[...query].map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <div className="btn-row">
            <button type="submit" name="answer" value="allow" className="btn btn-primary">
              Allow reading
            </button>
            <button type="submit" name="answer" value="refuse" className="btn btn-ghost">
              Don&apos;t allow
            </button>
          </div>
        </form>
      </Card>
    </div>
  );
}
