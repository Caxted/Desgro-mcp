import { Shell } from "@/components/shell";
import { Card } from "@/components/ui";
import { requireSession } from "@/lib/auth";
import { chatConfigured } from "@/lib/chat/config";
import ChatPanel from "./chat-panel";

export const dynamic = "force-dynamic";

export const metadata = { title: "Assistant · DesGro Daily" };

export default async function ChatPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const session = await requireSession("/chat");
  const { q } = await searchParams;
  const prefill = typeof q === "string" ? q.slice(0, 300) : "";

  return (
    <Shell name={session.name} active="chat">
      <div className="hero">
        <h1>Assistant</h1>
        <p className="sub">Ask about your day in plain words. It can look things up and line up changes for your OK.</p>
      </div>

      {chatConfigured() ? (
        <ChatPanel initialQuestion={prefill} />
      ) : (
        <Card title="One more step to switch this on" icon="sparkle">
          <p className="muted">
            The assistant isn&apos;t switched on for this site yet. Ask whoever set the site up to finish this last step. It takes
            a couple of minutes.
          </p>
          <details className="more">
            <summary>For whoever set up the site</summary>
            <p>
              Create an API key at console.anthropic.com, in the account that should pay for the assistant, and add it to this
              site&apos;s settings as <code>ANTHROPIC_API_KEY</code>. On Vercel that&apos;s Settings, then Environment
              Variables, followed by a redeploy. Optional: <code>CHAT_MODEL</code> (default <code>claude-opus-5-5</code>; set{" "}
              <code>claude-sonnet-5-5</code> for about half the price).
            </p>
          </details>
        </Card>
      )}
    </Shell>
  );
}
