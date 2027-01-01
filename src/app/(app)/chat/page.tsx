import { Icon, type IconName } from "@/components/icons";
import { AlertsToggle } from "@/components/meeting-alerts";
import { Card, LinkButton } from "@/components/ui";
import { requireSession } from "@/lib/auth";
import { chatConfigured } from "@/lib/chat/config";
import { PROVIDER_INFO } from "@/lib/ai/providers";
import { getProvider, getServiceKey } from "@/lib/settings";
import ChatPanel from "./chat-panel";

export const dynamic = "force-dynamic";

export const metadata = { title: "Nila · DesGro Daily" };

/** What the assistant can do, in the words an owner would use. Shown beside the chat on wide screens. */
const CAN_DO: { icon: IconName; title: string; text: string }[] = [
  { icon: "calendar", title: "Your calendar", text: "What's on today or this week, find a free slot, set up or move a meeting." },
  { icon: "mail", title: "Your email", text: "What each new email says and whether it needs an answer. It tells you when new mail comes, writes your reply, and sends it only after you say yes." },
  { icon: "check", title: "PDF reports", text: "Ask for a PDF of your Excel file, your emails or your day. It comes with tables, totals and page numbers, ready to print or share." },
  { icon: "sheet", title: "Your Excel files", text: "Open a file and it explains every tab, adds things up and answers questions. It never changes the file." },
  { icon: "sheet", title: "Your Google Sheets", text: "Ask which sheets you have, or ask about one by name. It finds the sheet, reads it and works out the figures." },
  { icon: "list", title: "Your tracker", text: "Add tasks and follow-ups, mark them done, change a due date." },
  { icon: "video", title: "Your meetings", text: "Set up a Google Meet with its link, and hear what was decided in a recent one." },
  { icon: "bell", title: "Reminders", text: "Say when, and it puts a reminder in your calendar that you are notified about." },
  { icon: "send", title: "WhatsApp", text: "Press the button under an answer, a PDF or a Meet link to send it. You choose who gets it." },
];

export default async function ChatPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  await requireSession("/chat");
  const { q, allowed } = await searchParams;
  const prefill = typeof q === "string" ? q.slice(0, 300) : "";
  const voice = Boolean(await getServiceKey("sarvam").catch(() => null));
  const { company } = PROVIDER_INFO[await getProvider()];

  return (
    <div className="page page-chat">
      <header className="page-head">
        <div>
          <h1 translate="no">Nila</h1>
          <p className="sub">Your AI assistant. Ask about your day in plain words. It can look things up and line up changes for your OK.</p>
        </div>
      </header>

      <div className="chat-layout">
        <div className="chat-main">
          <AlertsToggle offerOnly />
          {(await chatConfigured()) ? (
            <ChatPanel initialQuestion={prefill} voice={voice} allowed={allowed === "yes" || allowed === "no" ? allowed : undefined} />
          ) : (
            <Card title="One more step to switch this on" icon="sparkle">
              <p className="muted">
                Nila runs on your own {company} key, and none has been added yet. Paste it in Setup (step 4). It takes a
                couple of minutes, and you only do it once.
              </p>
              <div className="btn-row">
                <LinkButton href="/setup#assistant" variant="primary">
                  Add my key in Setup
                </LinkButton>
              </div>
            </Card>
          )}
        </div>

        <aside className="chat-rail" aria-label="What Nila can do">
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
