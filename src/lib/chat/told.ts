/**
 * The conversation as the assistant is told it. It remembers nothing between questions, so what happened on the cards
 * (shown, confirmed, refused) and in the app (new mail announced) goes along as notes. The notes are put with the
 * owner's NEXT message, never in the assistant's own words: seeing them there taught a model to write "a card was
 * shown" itself instead of preparing one.
 */
export type ToldCard = {
  kind: "approval" | "pending" | "file" | "allow";
  name?: string;
  title?: string;
  summary?: string;
  state?: "open" | "working" | "done" | "declined" | "failed" | "missed";
  message?: string;
  /** A Google Meet the card made: the assistant needs its link to pass it on. */
  share?: { url: string };
  email?: boolean;
  replyTo?: string;
  lines?: { label: string; value: string }[];
};
export type ToldMessage = { role: "user" | "assistant"; text: string; cards: ToldCard[]; from?: "app"; mailIds?: string[] };

const MAX_TEXT = 3000;
/** Room for one whole email. Together with the text this stays under the server's limit for one message. */
const MAX_NOTES = 4800;

function cardNote(c: ToldCard): string {
  if (c.kind === "approval") return `A "Review and approve" button was shown for: ${c.summary}`;
  if (c.kind === "file") return `You made the PDF "${c.name}" and the owner has it.`;
  if (c.kind === "allow") return "The owner was shown a button to let the app send email. They may have allowed it since: if they ask again, just call the send tool.";
  const what = c.email
    ? `the email${c.replyTo ? ` answering email id ${c.replyTo}` : ""} (${(c.lines ?? []).map((l) => `${l.label}: ${l.value}`).join("\n")})`
    : `"${c.title}"`;
  switch (c.state) {
    case "done":
      return `The owner agreed to ${what}. ${c.message ?? "Done."}${c.share ? ` Google Meet link: ${c.share.url}` : ""}`;
    case "declined":
      return `Not done, and no longer waiting: ${what}`;
    case "failed":
      return `The owner agreed to ${what}, but it didn't go through.`;
    default:
      return `Still waiting for the owner's Confirm: ${what}`;
  }
}

export function toldHistory(messages: ToldMessage[]): { role: "user" | "assistant"; content: string }[] {
  const out: { role: "user" | "assistant"; content: string }[] = [];
  let notes: string[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      const note = notes.join("\n").slice(0, MAX_NOTES);
      out.push({ role: "user", content: `${note ? `[Note from the app: ${note}]\n` : ""}${m.text.slice(0, MAX_TEXT)}` });
      notes = [];
      continue;
    }
    // The sender's name in "You have a new email from…" was chosen by a stranger, so only the email's id is passed on.
    if (m.mailIds) notes.push(`New email arrived, id ${m.mailIds.join(", ")}. The app asked the owner "Shall I read it?"`);
    notes.push(...m.cards.map(cardNote));
    if (m.from !== "app") out.push({ role: "assistant", content: m.text.slice(0, MAX_TEXT) });
  }
  return out;
}
