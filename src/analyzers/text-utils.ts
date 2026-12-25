export function countZhChars(text: string): number {
  // Count CJK + Latin alphanumeric + common Chinese punctuation excluding whitespace/markdown syntax
  const cleaned = text
    .replace(/^#+\s*/gm, "")
    .replace(/\s+/g, "");
  return cleaned.length;
}

export function splitParagraphs(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .split(/\n+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !/^[-*_]{3,}$/.test(p));
}

export function splitSentences(text: string): string[] {
  return text
    .replace(/\r\n/g, "\n")
    .split(/[。！？!?…\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
}

export function extractDialogues(text: string): string[] {
  const matches: string[] = [];
  const patterns = [/“([^”\n]{2,})”/g, /「([^」\n]{2,})」/g, /"([^"\n]{2,})"/g];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[1]) matches.push(m[1].trim());
    }
  }
  return matches;
}

export function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((acc, v) => acc + v, 0) / values.length;
}

export function stdDev(values: readonly number[]): number {
  if (values.length <= 1) return 0;
  const avg = mean(values);
  const variance = values.reduce((acc, v) => acc + (v - avg) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

export function stripPunctuationAndSpace(text: string): string {
  return text.replace(/[\s\p{P}\p{S}]+/gu, "");
}

export function buildCharShingles(text: string, size = 8): string[] {
  const clean = stripPunctuationAndSpace(text);
  if (clean.length < size) return [];
  const out: string[] = [];
  for (let i = 0; i <= clean.length - size; i += 1) {
    out.push(clean.slice(i, i + size));
  }
  return out;
}

export function buildCharBigrams(text: string): Set<string> {
  const clean = stripPunctuationAndSpace(text);
  const set = new Set<string>();
  for (let i = 0; i < clean.length - 1; i += 1) {
    set.add(clean.slice(i, i + 2));
  }
  return set;
}

export function jaccardSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const item of a) {
    if (b.has(item)) inter += 1;
  }
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}
