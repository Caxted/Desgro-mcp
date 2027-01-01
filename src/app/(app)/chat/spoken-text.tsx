"use client";

import { useRef } from "react";
import ReadAloud from "@/components/read-aloud";
import { getReplyLanguage } from "@/components/reply-language";
import { ShareText } from "@/components/whatsapp-share";
import { latinVoice } from "@/lib/chat/reply-language";

/** A finished reply, with buttons to hear it and to send it, both as it is shown. */
export default function SpokenText({ text, voice, share }: { text: string; voice: boolean; share: boolean }) {
  const words = useRef<HTMLParagraphElement>(null);
  const shown = () => words.current?.innerText ?? text;
  return (
    <>
      {/* Already in the language chosen under the chat: the picker at the top of the app must not translate it again. */}
      <p ref={words} className="msg-text" translate="no">
        {text}
      </p>
      {(voice || share) && (
        <div className="speak-row">
          {voice && <ReadAloud text={shown} latin={() => latinVoice(getReplyLanguage())} />}
          {share && <ShareText text={shown} className="btn btn-secondary speak" />}
        </div>
      )}
    </>
  );
}
