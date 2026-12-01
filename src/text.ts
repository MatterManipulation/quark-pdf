/** What Windows-1252 puts at 0x80–0x9F, which some PDFs' text maps leave as
 * the bare code (Chrome's, for a few fonts): a euro sign comes out as U+0080. */
const WINDOWS_1252 = [..."€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ"];
/** Apple's old private-use ligatures, by code point, which macOS fonts still map text to. */
const APPLE_LIGATURES = new Map([
  [0xf001, "fi"],
  [0xf002, "fl"],
]);

/**
 * A PDF's text as it reads: characters its text map got wrong put right (a
 * code left in Windows-1252, a ligature in a private-use slot), and
 * ligatures spelled out, so "ﬁrst" is found by "first".
 */
export function repairText(text: string): string {
  let repaired = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 0x80 && code <= 0x9f) repaired += WINDOWS_1252[code - 0x80] ?? char;
    else if (APPLE_LIGATURES.has(code)) repaired += APPLE_LIGATURES.get(code);
    else if (code >= 0xfb00 && code <= 0xfb06) repaired += char.normalize("NFKC");
    else repaired += char;
  }
  return repaired;
}
