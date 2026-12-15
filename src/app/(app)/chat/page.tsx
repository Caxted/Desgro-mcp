import { Icon, type IconName } from "@/components/icons";
import { Card } from "@/components/ui";
import { requireSession } from "@/lib/auth";
import { chatConfigured } from "@/lib/chat/config";
import ChatPanel from "./chat-panel";

export const dynamic = "force-dynamic";

export const metadata = { title: "Assistant · DesGro Daily" };

/** What the assistant can do, in the words an owner would use. Shown beside the chat on wide screens. */
const CAN_DO: { icon: IconName; title: string; text: string }[] = [
  { icon: "calendar", title: "Your calendar", text: "What's on today or this week, find a free slot, set up or move a meeting." },
  { icon: "mail", title: "Your email", text: "Which emails need an answer. It can write a draft and leave it in Gmail. It never sends." },
  { icon: "list", title: "Your tracker", text: "Add tasks and follow-ups, mark them done, change a due date." },
  { icon: "video", title: "Your meetings", text: "What was decided in a recent Google Meet, and the action items." },
];

export default async function ChatPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  await requireSession("/chat");
  const { q } = await searchParams;
  const prefill = typeof q === "string" ? q.slice(0, 300) : "";

  return (
    <div className="page page-chat">
      <header className="page-head">
        <div>
          <h1>Assistant</h1>
          <p className="sub">Ask about your day in plain words. It can look things up and line up changes for your OK.</p>
        </div>
      </header>

      <div className="chat-layout">
        <div className="chat-main">
          {chatConfigured() ? (
            <ChatPanel initialQuestion={prefill} />
          ) : (
            <Card title="One more step to switch this on" icon="sparkle">
              <p className="muted">
                The assistant isn&apos;t switched on for this site yet. Ask whoever set the site up to finish this last step. It
                takes a couple of minutes.
              </p>
              <details className="more">
                <summary>For whoever set up the site</summary>
                <p>
                  Create an API key at console.anthropic.com, in the account that should pay for the assistant, and add it to
                  this site&apos;s settings as <code>ANTHROPIC_API_KEY</code>. On Vercel that&apos;s Settings, then Environment
                  Variables, followed by a redeploy. Optional: <code>CHAT_MODEL</code> (default <code>claude-opus-5-5</code>; set{" "}
                  <code>claude-sonnet-5-5</code> for about half the price).
                </p>
              </details>
            </Card>
          )}
        </div>

        <aside className="chat-rail" aria-label="What the assistant can do">
          <h2 className="rail-title">What it can do</h2>
          <ul className="rail-list">
            {CAN_DO.map((c) => (
              <li key={c.title}>
                <span className="rail-icon" aria-hidden="true">
                  <Icon name={c.icon} size={17} />
                </span>
                <div>
                  <p className="rail-name">{c.title}</p>
                  <p className="rail-text">{c.text}</p>
                </div>
              </li>
            ))}
          </ul>
          <p className="rail-note">
            <Icon name="shield" size={16} />
            <span>Anything that changes something waits for your OK first.</span>
          </p>
        </aside>
      </div>
    </div>
  );
}
