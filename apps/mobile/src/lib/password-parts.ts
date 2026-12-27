/** How the password sheet shows a password. */

export type Part = { kind: "letter" | "digit" | "symbol"; text: string };

/** Even lines of at most 16 characters, each cut where the kind of character changes. */
export function passwordLines(password: string, max = 16): Part[][] {
  // Up to 12 characters stay in one line.
  const count = password.length <= 12 ? 1 : Math.max(2, Math.ceil(password.length / max));
  const length = Math.ceil(password.length / count);
  const lines: Part[][] = [];
  for (let i = 0; i < password.length; i += length) {
    const parts: Part[] = [];
    for (const text of password.slice(i, i + length)) {
      const kind = /[a-z]/i.test(text) ? "letter" : /[0-9]/.test(text) ? "digit" : "symbol";
      const last = parts.at(-1);
      if (last?.kind === kind) last.text += text;
      else parts.push({ kind, text });
    }
    lines.push(parts);
  }
  return lines;
}

export type Strength = "weak" | "fair" | "strong" | "veryStrong";

/** What so many bits are worth against someone who can try offline. */
export function strengthOf(bits: number): Strength {
  if (bits < 50) return "weak";
  if (bits < 70) return "fair";
  return bits < 100 ? "strong" : "veryStrong";
}
