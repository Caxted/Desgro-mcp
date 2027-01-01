"use client";

/**
 * Sending to WhatsApp what a plain link can't: words as they are on the screen when pressed, and PDF files. Nothing
 * is sent by the app: WhatsApp (or the phone's Share window) opens, and the owner presses send there.
 */
import { useState } from "react";
import { Icon } from "@/components/icons";
import { fitsInLink, whatsappUrl } from "@/lib/whatsapp";

const WHATSAPP_WEB = "https://web.whatsapp.com/";
/** The Share window was closed by the person, which is not a failure. */
const closed = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

function Send({ onPress, note, className }: { onPress: () => void; note: string; className: string }) {
  return (
    <>
      <button type="button" className={className} onClick={onPress}>
        <Icon name="send" size={16} />
        Send on WhatsApp
      </button>
      {note && (
        <p className="muted small share-note" role="status">
          {note}{" "}
          <a href={WHATSAPP_WEB} target="_blank" rel="noopener noreferrer">
            Open WhatsApp
          </a>
        </p>
      )}
    </>
  );
}

export function ShareText({ text, className = "btn btn-ghost btn-sm" }: { text: () => string; className?: string }) {
  const [note, setNote] = useState("");

  async function share() {
    setNote("");
    const words = text();
    if (fitsInLink(words)) return void window.open(whatsappUrl(words), "_blank", "noopener,noreferrer");
    // Too long for a link: the Share window takes any length. Without one, the words are copied to paste.
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ text: words });
        return;
      } catch (e) {
        if (closed(e)) return;
      }
    }
    try {
      await navigator.clipboard.writeText(words);
      setNote("This is too long for a link, so it has been copied. Paste it into a chat.");
    } catch {
      setNote("This is too long for a link. Select the words, copy them and paste them into a chat.");
    }
  }

  return <Send onPress={() => void share()} note={note} className={className} />;
}

export function SharePdf({ pdf, name, className = "btn btn-secondary" }: { pdf: Blob; name: string; className?: string }) {
  const [note, setNote] = useState("");

  async function share() {
    setNote("");
    const file = new File([pdf], name, { type: "application/pdf" });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return;
      } catch (e) {
        if (closed(e)) return setNote("No WhatsApp in that list? Download the PDF and attach it in a chat.");
      }
    }
    // No Share window for files here: save the PDF, so it can be attached by hand.
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    setNote("The PDF has been downloaded. In WhatsApp, open a chat and attach it with the paperclip.");
  }

  return <Send onPress={() => void share()} note={note} className={className} />;
}
