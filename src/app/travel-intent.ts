// "Take me to Zermatt", "can you fly me to Mars?", "I want to go to Tokyo", "let's visit the Matterhorn": a request to
// be somewhere else, and where. The destination is resolved by the caller: something in the sky by name, a place on
// your horizon, or a place on Earth by geocoding.
const VERB = String.raw`(?:take|bring|fly|send|move|get|beam|teleport|transport|drop|put)(?:\s+(?:me|us))?\s+(?:over\s+)?(?:to|into|in|at|on)|travel(?:\s+(?:me|us))?\s+to|go(?:\s+over)?\s+to|head\s+(?:over\s+)?to|visit|land\s+(?:at|in|on)|jump\s+to|fly\s+over`;
const RE = new RegExp(String.raw`^(?:(?:ok(?:ay)?|hey|now|so|and|please)[,\s]+)*(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?|i(?:'d|\s+would)\s+(?:like|love)\s+to\s+|i\s+(?:want|wanna)\s+(?:to\s+)?|let'?s\s+|(?:let\s+me|lemme)\s+)?(?:${VERB})\s+(.+?)[\s,]*(?:please|now|next|then)?[\s?.!]*$`, 'i');

/** Where a travel request wants to go ("the Moon" → "Moon"), or null when the text isn't one. */
export function travelRequest(text: string): string | null {
  if (/^(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?(?:take|bring|fly|send|get|beam)\s+(?:me|us)\s+there(?:\s+please)?[\s?.!]*$|^(?:let'?s\s+)?go\s+there[\s?.!]*$/i.test(text.trim())) return "there";
  const m = RE.exec(text.trim());
  if (!m) return null;
  const dest = m[1].replace(/^(?:the|a|an)\s+/i, '').replace(/\s+(?:please|now|instead|again)$/i, '').trim();
  return dest && dest.length <= 80 ? dest : null;
}

/** "there", "it", "this place": the thing being talked about. */
export const meansHere = (dest: string) => /^(?:there|it|this|that|this (?:one|place|peak|mountain|town|planet)|that (?:one|place|peak|mountain|town|planet))$/i.test(dest);
