// When a paid provider (text model, image model, GPU, voice) is out of funds,
// customers cannot fix it. They are sent to the admin, who tops up the account.
// The message is deliberately generic: it never names the provider.

export const ADMIN_WHATSAPP = "2348151725194";
export const CONTACT_ADMIN_PHRASE = "contact the admin on WhatsApp";
export const CREDITS_EXHAUSTED_MESSAGE =
  `This feature is paused because our credits have run out. Please ${CONTACT_ADMIN_PHRASE} to top them up, then try again.`;

export function adminWhatsAppUrl(text = "Hi, credits have run out on Clipweave. Please top them up.") {
  return `https://wa.me/${ADMIN_WHATSAPP}?text=${encodeURIComponent(text)}`;
}

export function isCreditsMessage(text: unknown): text is string {
  return typeof text === "string" && text.includes(CONTACT_ADMIN_PHRASE);
}

const FUNDING_CODES = new Set(["credit_balance_exhausted", "insufficient_quota", "billing_hard_limit_reached", "insufficient_funds"]);

/** OpenAI SDK errors that mean "the account has no money", not "try again later". */
export function isOpenAIFundingError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { status, code, type } = error as { status?: unknown; code?: unknown; type?: unknown };
  return status === 402 || (typeof code === "string" && FUNDING_CODES.has(code)) ||
    (typeof type === "string" && FUNDING_CODES.has(type));
}
