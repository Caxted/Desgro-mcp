import type { ReactNode } from "react";
import { AlertsToggle } from "@/components/meeting-alerts";
import { pushReady } from "@/lib/push";
import { Icon } from "@/components/icons";
import { Callout, Card, LinkButton, Pill } from "@/components/ui";
import { appUrl, requireSession } from "@/lib/auth";
import { chatConfigured } from "@/lib/chat/config";
import { claudeConnection } from "@/lib/claude/oauth";
import { loadStatus, trackerConfigured } from "@/lib/dashboard-data";
import { shortDate } from "@/lib/format";
import { MODEL_PREFERENCES, PROVIDER_INFO } from "@/lib/ai/providers";
import {
  anthropicKeyInfo,
  canSaveConnection,
  getProvider,
  getPushWords,
  getSavedModel,
  mcpKeyInfo,
  pushKeyInfo,
  pushProblem,
  serviceKeyInfo,
  tallyInfo,
} from "@/lib/settings";
import { storeSummary } from "@/lib/store";
import { connectExtraHref, problemFromStatus } from "@/lib/problems";
import { missingCore } from "@/lib/scopes";
import { pushedCompanies, staleWarning } from "@/lib/tally/push";
import AiChooser from "./ai-chooser";
import AssistantKeyForm from "./assistant-key-form";
import BootstrapButton from "./bootstrap-button";
import ClaudeConnection from "./claude-connection";
import McpKeyForm from "./mcp-key-form";
import ServiceKeyForm from "./service-key-form";
import TallyForm, { TallyWords } from "./tally-form";
import TallyPushForm, { type TallyPushInfo } from "./tally-push-form";

export const dynamic = "force-dynamic";

export default async function SetupPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  await requireSession("/setup");
  const params = await searchParams;
  const demo = params.demo === "1";
  const justConnected = params.connected === "1";
  const connectFailed = params.connected === "failed";

  const status = await loadStatus(demo);
  const connected = status.state === "connected";
  const coreMissing = connected ? missingCore(status.groups) : [];
  const googleDone = connected && coreMissing.length === 0;
  const trackerReady = await trackerConfigured();
  // In sample mode this step shows its empty state, so nothing about the real key appears next to sample data.
  const assistantReady = !demo && (await chatConfigured());
  const provider = await getProvider();
  const ai = PROVIDER_INFO[provider];
  const keyInfo = demo ? null : provider === "anthropic" ? await anthropicKeyInfo() : await serviceKeyInfo(provider);
  const model = demo || provider === "anthropic" ? null : ((await getSavedModel(provider)) ?? MODEL_PREFERENCES[provider][0]);
  const sarvam = demo ? null : await serviceKeyInfo("sarvam");
  const storage = storeSummary();
  const mcpUrl = appUrl("/api/mcp").toString();
  const mcpInfo = demo ? null : await mcpKeyInfo();
  const tally = demo ? null : await tallyInfo();
  const push = await loadPush(demo);
  const claude = demo ? null : await claudeConnection();
  const receiving = tally === null && push.companies.length > 0;
  const tallyDone = Boolean(tally && tally.companies.length > 0) || receiving;

  return (
    <div className="page page-narrow">
      <header className="page-head">
        <div>
          <h1>Setup</h1>
          <p className="sub">Four short steps, done once. Each one tells you when it&apos;s finished.</p>
        </div>
      </header>

      {justConnected && !demo && (
        <Callout tone={googleDone ? "ok" : "warn"} title={googleDone ? "Google is connected" : "Google is connected, but something was left out"}>
          {googleDone
            ? "That's all there is to it. Nothing to copy or paste."
            : "A permission was left unticked on Google's screen. Press the button in step 2 again and keep every box ticked."}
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

      {/* ---------- 1. The company's accounts (Tally): first, because it is what Today leads with ---------- */}
      <Step
        id="tally"
        n={1}
        done={tallyDone}
        title="Connect your accounts (Tally)"
        pill={tallyDone ? <Pill tone="ok">Connected</Pill> : <Pill>Not connected</Pill>}
      >
        <p className="muted">
          Shows each company&apos;s cash and bank, what customers owe you, what you owe suppliers, sales, profit, stock and fixed assets at
          the top of Today, on the Accounts page and in Nila&apos;s answers. It only reads: nothing can be added, changed or deleted in Tally
          from here.
        </p>
        {/* One way in or the other. A connection this site makes itself wins, so both are only offered while neither is set up. */}
        {push.createdLabel === null && <TallyForm info={tally} canSave={canSaveConnection()} demo={demo} />}
        {(tally === null || push.createdLabel !== null) && (
          <div style={{ marginTop: 18 }}>
            <p className="row-title">{push.createdLabel === null ? "Is Tally on a hosting company\u2019s computer?" : "Tally sends its figures here"}</p>
            <p className="muted small">
              When this site can&apos;t call Tally, a small add-on inside Tally sends the figures here instead, every 15 minutes while Tally is
              open. The settings file tells that add-on where to send. Whoever builds the add-on needs it.
            </p>
            {tally !== null && (
              <Callout tone="warn" title="Not in use at the moment">
                This site also has a direct connection to Tally ({tally.host}), and that one is used.
              </Callout>
            )}
            <TallyPushForm info={push} canSave={canSaveConnection()} demo={demo} insecure={!mcpUrl.startsWith("https://")} />
            {receiving && <TallyWords words={await getPushWords()} canSave={canSaveConnection()} />}
          </div>
        )}
        <details className="more">
          <summary>What do I need for this?</summary>
          <p>
            TallyPrime has to be open on the office computer with the companies loaded, and its HTTP server switched on (port 9000 is the
            usual one; TallyPrime&apos;s help calls it &ldquo;TallyPrime as server&rdquo;).
          </p>
          <p>
            This site is on the internet and Tally is on a computer in the office, so the two need a safe link between them. Tally has no
            logins or API keys of its own. Whoever looks after that computer sets up a tunnel or gateway in front of Tally (Tally&apos;s own
            documentation describes this), and that is what gives you the address and, if it asks for one, the key.
          </p>
          <p>
            Use an <code>https://</code> address. A plain <code>http://</code> address across the internet lets anyone on the way read the key.
            Two companies can share one address: tick both after checking.
          </p>
        </details>
      </Step>

      {/* ---------- 2. Google ---------- */}
      <Step
        id="google"
        n={2}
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
            Writing emails is optional. Allow it if you want Nila to reply to people for you. She shows you the whole
            email first and it is sent only when you press Confirm or say &ldquo;send it&rdquo;.
          </p>
          <p>
            Meeting notes are optional too. They let Nila read your past Google Meet calls. Google only writes a
            transcript when someone turned on transcription during the call, which usually needs a paid Google Workspace plan.
            Without one you can still add a Meet link to any event you create.
          </p>
        </details>
      </Step>

      {/* ---------- 3. Tracker sheet ---------- */}
      <Step
        id="tracker"
        n={3}
        done={trackerReady}
        title="Create your tracker"
        pill={trackerReady ? <Pill tone="ok">Ready</Pill> : <Pill>Not created yet</Pill>}
      >
        <p className="muted">
          One Google Sheet that keeps your clients, tasks and follow-ups. It&apos;s created in your own Google Drive.
        </p>
        <BootstrapButton alreadyConfigured={trackerReady} disabled={!googleDone || demo} />
        {!googleDone && <p className="muted small">Connect Google first (step 2).</p>}
      </Step>

      {/* ---------- 4. The assistant ---------- */}
      <Step
        id="assistant"
        n={4}
        done={assistantReady}
        title="Switch on Nila"
        pill={assistantReady ? <Pill tone="ok">Ready</Pill> : <Pill>Needs your key</Pill>}
      >
        <p className="muted">
          {assistantReady
            ? "Ask it about your day in your own words, or ask it to add a task or a meeting. It always shows you what it is about to do and waits for your OK."
            : `Nila is your AI assistant: the chat page where you ask questions and give instructions. It runs on your own ${ai.company} account, so ${ai.company} bills you directly for what you use. Paste your key once, here.`}
        </p>
        <AiChooser current={provider} disabled={demo || !storage.durable} />
        {provider === "anthropic" ? (
          <AssistantKeyForm source={keyInfo?.source ?? null} hint={keyInfo?.hint ?? null} canSave={canSaveConnection()} demo={demo} />
        ) : (
          <ServiceKeyForm
            key={provider}
            service={provider}
            company={ai.company}
            keysUrl={ai.keysUrl}
            placeholder={ai.placeholder}
            source={keyInfo?.source ?? null}
            hint={keyInfo?.hint ?? null}
            model={keyInfo ? model : null}
            canSave={canSaveConnection()}
            demo={demo}
          />
        )}
      </Step>

      {/* ---------- optional: translation and voice ---------- */}
      <Card id="notifications" title="Notifications on your phone" icon="bell" aside={pushReady() ? <Pill tone="ok">Ready</Pill> : <Pill>Not set up</Pill>}>
        {pushReady() ? (
          <>
            <p className="muted">
              A notification 15 to 20 minutes before each meeting, one at the time of each reminder you asked Nila for, one at 8 AM with the tasks and
              follow-ups that are due, and one at 8 PM with tomorrow&apos;s calendar, even when the app is closed. Turn it on once on each phone or computer
              that should get them.
            </p>
            <AlertsToggle />
          </>
        ) : (
          <>
            <p className="muted">
              To reach your phone while the app is closed, this site needs a small free clock called QStash. On Vercel, open this project and:
            </p>
            <ol className="keysteps">
              <li>
                Open <strong>Storage</strong>, choose <strong>Upstash</strong>, then <strong>QStash</strong>, and connect it to this project.
              </li>
              <li>
                Check that <code>QSTASH_TOKEN</code> is now listed under <strong>Settings, Environment Variables</strong>.
              </li>
              <li>
                Open <strong>Deployments</strong> and <strong>Redeploy</strong> the newest one. Then come back here and press Turn on.
              </li>
            </ol>
          </>
        )}
      </Card>

      <Card id="voice" title="Translation and voice (Sarvam)" icon="globe" aside={sarvam ? <Pill tone="ok">Ready</Pill> : <Pill>Optional</Pill>}>
        <p className="muted">
          Adds a language button at the top (English, Malayalam, Hindi), &ldquo;Read aloud&rdquo; under Nila&apos;s replies and a
          microphone for asking by voice. While Malayalam or Hindi is chosen, the words on screen, including email subjects, names and
          amounts, are sent to Sarvam to be translated. What you record is sent to Sarvam to be written down.
        </p>
        <ServiceKeyForm
          service="sarvam"
          company="Sarvam"
          keysUrl="https://dashboard.sarvam.ai"
          placeholder="sk_…"
          source={sarvam?.source ?? null}
          hint={sarvam?.hint ?? null}
          canSave={canSaveConnection()}
          demo={demo}
        />
      </Card>

      {/* ---------- optional: the owner's own Claude account ---------- */}
      <Card id="claude" title="Use it inside Claude" icon="plug" aside={claude ? <Pill tone="ok">Connected</Pill> : <Pill>Optional</Pill>}>
        <p className="muted">
          Ask about your business in your own Claude app, on your own Claude plan. No API credit is needed. Claude can only read: it can&apos;t
          add, change, delete or send anything. Nila on this site still needs its own key.
        </p>
        <ClaudeConnection
          url={mcpUrl}
          since={claude && shortDate(claude.since.slice(0, 10))}
          until={claude && shortDate(claude.until.slice(0, 10))}
          canSave={canSaveConnection()}
          demo={demo}
        />
      </Card>

      {/* ---------- optional: other AI apps ---------- */}
      <Card id="connect" title="Connect other AI apps" icon="plug" aside={<Pill>Optional</Pill>}>
        <p className="muted">
          Lets Claude Code, or another AI app that supports MCP, read your day and prepare changes for your approval, using your own
          account. Most people never need this: Today and Nila already do the job.
        </p>
        <McpKeyForm
          source={mcpInfo?.source ?? null}
          createdLabel={mcpInfo?.source === "saved" ? shortDate(mcpInfo.createdAt.slice(0, 10)) : null}
          canSave={canSaveConnection()}
          demo={demo}
          mcpUrl={mcpUrl}
        />
        <details className="more">
          <summary>Which apps work, and what can they do?</summary>
          <p>
            Claude Code works. So should any app that lets you add an MCP server over HTTP with a custom <code>Authorization</code>{" "}
            header. For the Claude app itself, use &ldquo;Use it inside Claude&rdquo; above: it needs no key and can only read.
          </p>
          <p>
            Apps connected this way can add tasks, follow-ups and new events straight away, without the Confirm step you get with
            Nila. Bigger changes (moving an event, editing sheet cells, saving an email draft) still need your approval on this
            site. Connect only apps you trust, and treat the key like a password: anyone who has it can read your calendar, inbox and
            tracker through this site.
          </p>
          <p className="muted small">
            This site&apos;s address for them: <code>{mcpUrl}</code>
          </p>
        </details>
      </Card>
    </div>
  );
}

/** What has arrived from the add-on inside Tally, in words. A storage hiccup must not take the whole Setup page down. */
async function loadPush(demo: boolean): Promise<TallyPushInfo> {
  const key = demo ? null : await pushKeyInfo();
  if (!key) return { createdLabel: null, companies: [], problem: null };
  const when = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(iso));
  const [companies, problem] = await Promise.all([pushedCompanies().catch(() => []), pushProblem()]);
  return {
    createdLabel: shortDate(key.createdAt.slice(0, 10)),
    companies: companies.map((c) => ({ name: c.name, asOn: c.asOn, received: when(c.receivedAt), stale: staleWarning(c.receivedAt) !== null })),
    problem: problem && { when: when(problem.at), message: problem.message },
  };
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
