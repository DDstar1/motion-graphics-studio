type OutputItem = { type?: string; phase?: string; content?: ReadonlyArray<{ type?: string; text?: string }> };

/**
 * Text of the model's final answer in a Responses API result.
 *
 * `response.output_text` joins every message, so a stray early answer emitted
 * before a tool call (e.g. `{"cues":[]}`) followed by the real answer produces
 * invalid JSON. Prefer the message marked `final_answer`, then the last message.
 */
export function finalOutputText(response: { output?: ReadonlyArray<unknown>; output_text?: string }) {
  const messages = (response.output ?? [])
    .filter((item): item is OutputItem => Boolean(item && typeof item === "object" && (item as OutputItem).type === "message"));
  const finals = messages.filter(item => item.phase === "final_answer");
  const chosen = (finals.length ? finals : messages).at(-1);
  const text = chosen?.content?.filter(part => part.type === "output_text").map(part => part.text ?? "").join("");
  return text || response.output_text || "";
}
