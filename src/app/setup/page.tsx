import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import CopyButton from "@/components/copy-button";
import { Icon } from "@/components/icons";
import { Callout, LinkButton, Pill } from "@/components/ui";
import { appUrl, requireSession } from "@/lib/auth";
import { chatConfigured } from "@/lib/chat/config";
import { loadStatus, trackerConfigured } from "@/lib/dashboard-data";
import { storeSummary } from "@/lib/store";
import { connectExtraHref, problemFromStatus } from "@/lib/problems";
import { missingCore } from "@/lib/scopes";
import BootstrapButton from "./bootstrap-button";

export const dynamic = "force-dynamic";

export default async function SetupPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const session = await requireSession("/setup");
  const params = await searchParams;
  const demo = params.demo === "1";
  const justConnected = params.connected === "1";
  const connectFailed = params.connected === "failed";

  const status = await loadStatus(demo);
  const connected = status.state === "connected";
  const coreMissing = connected ? missingCore(status.groups) : [];
  const googleDone = connected && coreMissing.length === 0;
  const trackerReady = await trackerConfigured();
  const assistantReady = chatConfigured();
  const storage = storeSummary();
  const mcpUrl = appUrl("/api/mcp").toString();
  const command = `claude mcp add --transport http desgro ${mcpUrl} --header "Authorization: Bearer YOUR_MCP_API_KEY"`;

  return (
    <Shell name={session.name} active="setup" demo={demo}>
      <div className="hero">
        <h1>Setup</h1>
        <p className="sub">Three short steps, done once. Each one tells you when it&apos;s finished.</p>
      </div>

      {justConnected && !demo && (
        <Callout tone={googleDone ? "ok" : "warn"} title={googleDone ? "Google is connected" : "Google is connected, but something was left out"}>
          {googleDone
            ? "That's all there is to it. Nothing to copy or paste."
            : "A permission was left unticked on Google's screen. Press the button in step 1 again and keep every box ticked."}
        </Callout>
      )}
      {connectFailed && !demo && (
        <Callout tone="bad" title="Google said yes, but the connection couldn't be saved">
          Please try again in a minute. If it keeps happening, tell whoever set up this site.
        </Callout>
      )}
      {!storage.durable && !demo && (
        <Callout tone="warn" title="This site can't remember your settings yet">
          Connecting Google, and links that should only work once, need a small free storage service. Whoever set up this site
          needs to switch it on. Until then, settings are lost whenever the site restarts.
          <details className="more">
            <summary>For whoever set up this site</summary>
            <p>
              On Vercel: open the project, go to Storage, create an Upstash Redis database (the free plan is plenty) and
              connect it to this project, then redeploy. That adds <code>KV_REST_API_URL</code> and{" "}
              <code>KV_REST_API_TOKEN</code> by itself. Elsewhere, set <code>UPSTASH_REDIS_REST_URL</code> and{" "}
              <code>UPSTASH_REDIS_REST_TOKEN</code>. Running on your own computer needs nothing: it saves to a{" "}
              <code>.data</code> folder.
            </p>
          </details>
        </Callout>
      )}

      {/* ---------- 1. Google ---------- */}
      <Step
        id="google"
        n={1}
        done={googleDone}
        title="Connect Google"
        pill={
          googleDone ? (
            <Pill tone="ok">Connected</Pill>
          ) : status.state === "expired" ? (
            <Pill tone="warn">Reconnect needed</Pill>
          ) : connected ? (
            <Pill tone="warn">Needs a permission</Pill>
          ) : (
            <Pill>Not connected</Pill>
          )
        }
      >
        <p className="muted">Lets this app see your calendar, your inbox and your sheets.</p>

        {status.state === "connected" ? (
          <ul className="checks">
            {status.groups.map((g) => (
              <li key={g.id}>
                <span className={g.granted ? "check-mark on" : "check-mark"}>
                  <Icon name={g.granted ? "check" : g.optional ? "plug" : "x"} size={13} />
                </span>
                <div>
                  <p className="row-title">
                    {g.label}
                    {g.optional && (
                      <span className="inline-pill">
                        <Pill>Optional</Pill>
                      </span>
                    )}
                  </p>
                  <p className="muted small">{g.usedFor}</p>
                </div>
                {g.optional && !g.granted && g.extra && (
                  <div className="row-aside" style={{ marginLeft: "auto" }}>
                    <LinkButton href={connectExtraHref(g.extra)} variant="secondary" small>
                      Allow
                    </LinkButton>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">{problemFromStatus(status).body}</p>
        )}

        <div className="btn-row" style={{ marginTop: 4 }}>
          <LinkButton href="/api/auth/google?mode=connect" variant={googleDone ? "secondary" : "primary"}>
            {googleDone ? "Reconnect Google" : coreMissing.length > 0 ? "Allow the missing permissions" : "Connect Google"}
          </LinkButton>
        </div>

        <details className="more">
          <summary>What happens next?</summary>
          <p>
            Google asks you to confirm. Keep every box ticked, then press Allow. You land back here with everything
            connected. There is nothing to copy or paste.
          </p>
          <p>
            Email drafts are optional. Google has no &ldquo;drafts only&rdquo; permission, so allowing them technically
            also lets an app send email. This app never sends anything, which is why it&apos;s off unless you choose it.
          </p>
          <p>
            Meeting notes are optional too. They let the assistant read your past Google Meet calls. Google only writes a
            transcript when someone turned on transcription during the call, which usually needs a paid Google Workspace plan.
            Without one you can still add a Meet link to any event you create.
          </p>
        </details>
      </Step>

      {/* ---------- 2. Tracker sheet ---------- */}
      <Step
        id="tracker"
        n={2}
        done={trackerReady}
        title="Create your tracker"
        pill={trackerReady ? <Pill tone="ok">Ready</Pill> : <Pill>Not created yet</Pill>}
      >
        <p className="muted">
          One Google Sheet that keeps your clients, tasks and follow-ups. It&apos;s created in your own Google Drive.
        </p>
        <BootstrapButton alreadyConfigured={trackerReady} disabled={!googleDone || demo} />
        {!googleDone && <p className="muted small">Connect Google first (step 1).</p>}
      </Step>

      {/* ---------- 3. The assistant ---------- */}
      <Step
        id="assistant"
        n={3}
        done={assistantReady}
        title="Switch on the assistant"
        pill={assistantReady ? <Pill tone="ok">Ready</Pill> : <Pill>Needs one more step</Pill>}
      >
        {assistantReady ? (
          <>
            <p className="muted">
              Ask it about your day in your own words, or ask it to add a task or a meeting. It always shows you what it is
              about to do and waits for your OK.
            </p>
            <div className="btn-row">
              <LinkButton href="/chat" variant="secondary">
                Open the assistant
              </LinkButton>
            </div>
          </>
        ) : (
          <>
            <p className="muted">
              The assistant is the chat page where you ask questions and give instructions. It needs one last thing from
              whoever set this site up, which takes a couple of minutes.
            </p>
            <details className="more">
              <summary>For whoever set up this site</summary>
              <p>
                Create an API key at console.anthropic.com, in the account that should pay for the assistant, and add it to
                this site&apos;s settings as <code>ANTHROPIC_API_KEY</code>. On Vercel that is Settings, Environment
                Variables, then redeploy. Cost is billed to that account, by use.
              </p>
            </details>
          </>
        )}
      </Step>

      {/* ---------- for developers: other AI apps ---------- */}
      <section className="card" id="claude" aria-label="Use it from other AI apps">
        <details className="more" style={{ marginTop: 0 }}>
          <summary>Advanced: also use it from Claude Code or another AI app</summary>
          <p>
            This app can also be plugged into other AI apps that support MCP. Run this once in a terminal and that app can
            read your day and prepare changes for your approval. Replace <code>YOUR_MCP_API_KEY</code> with the{" "}
            <code>MCP_API_KEY</code> setting.
          </p>
          <div className="code">
            <code>{command}</code>
            <CopyButton text={command} />
          </div>
          <p className="muted small">
            Keep that key private, like a password. Anyone who has it can read your calendar, inbox and tracker through this
            app. To use it from the web or a phone, this site has to be online (deployed), and the address above becomes
            your live address.
          </p>
        </details>
      </section>
    </Shell>
  );
}

function Step({
  id,
  n,
  title,
  pill,
  done,
  children,
}: {
  id: string;
  n: number;
  title: string;
  pill?: ReactNode;
  done?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={done ? "card step-done" : "card"} id={id} aria-label={title}>
      <div className="step-head">
        <span className="step-num">{done ? <Icon name="check" size={16} /> : n}</span>
        <h2>{title}</h2>
        {pill}
      </div>
      <div className="step-body">{children}</div>
    </section>
  );
}
