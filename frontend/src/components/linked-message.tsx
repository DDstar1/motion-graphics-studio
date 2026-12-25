import { adminWhatsAppUrl, CONTACT_ADMIN_PHRASE, isCreditsMessage } from "@/lib/credit-support";

// Shows a message as text, turning the "contact the admin on WhatsApp" phrase
// of an out-of-credits message into a WhatsApp link.
export function LinkedMessage({ text }: { text: string | null | undefined }) {
  if (!text || !isCreditsMessage(text)) return <>{text}</>;
  const at = text.indexOf(CONTACT_ADMIN_PHRASE);
  return (
    <>
      {text.slice(0, at)}
      <a href={adminWhatsAppUrl()} target="_blank" rel="noreferrer" style={{ color: "inherit", fontWeight: 700, textDecoration: "underline" }}>
        {CONTACT_ADMIN_PHRASE}
      </a>
      {text.slice(at + CONTACT_ADMIN_PHRASE.length)}
    </>
  );
}
