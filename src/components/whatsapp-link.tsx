import { Icon } from "@/components/icons";
import { whatsappUrl } from "@/lib/whatsapp";

/** Opens WhatsApp with the words written out. The owner picks who they go to and presses send there. */
export default function WhatsAppLink({ text, label = "Send on WhatsApp", className = "btn btn-secondary" }: { text: string; label?: string; className?: string }) {
  return (
    <a className={className} href={whatsappUrl(text)} target="_blank" rel="noopener noreferrer">
      <Icon name="send" size={16} />
      {label}
    </a>
  );
}
