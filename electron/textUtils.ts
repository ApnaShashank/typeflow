/**
 * Splits text into typing tokens where CRLF (\r\n) is a single newline token
 * and non-BMP Unicode characters (surrogate pairs) remain intact as single tokens.
 */
export function tokenizeTextForTyping(text: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < text.length) {
    const code = text.codePointAt(i)!;
    const step = code > 0xffff ? 2 : 1;
    const ch = text.slice(i, i + step);

    if (ch === '\r' && i + 1 < text.length && text[i + 1] === '\n') {
      tokens.push('\r\n');
      i += 2;
      continue;
    }
    tokens.push(ch);
    i += step;
  }
  return tokens;
}

export function countLines(text: string): number {
  if (text.length === 0) return 0;
  return text.split(/\r\n|\r|\n/).length;
}

export function computeFirstDiffIndex(a: string, b: string): number {
  const minLen = Math.min(a.length, b.length);
  for (let i = 0; i < minLen; i++) {
    if (a[i] !== b[i]) return i;
  }
  return a.length === b.length ? -1 : minLen;
}
