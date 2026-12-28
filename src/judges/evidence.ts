import { stripPunctuationAndSpace } from "../analyzers/text-utils.js";
import type {
  EditorialVerdictPassResult,
  EvidenceIssue,
  LogicPassResult,
  ProsePassResult,
  RetentionPassResult,
} from "../types.js";

/**
 * Verify that an LLM-cited quote actually occurs in the chapter body.
 * Checks exact match first, then whitespace/punctuation-normalized substring match (min 6 meaningful chars).
 */
export function verifyQuoteInText(quote: string, sourceText: string): boolean {
  const trimmed = quote.trim();
  if (!trimmed) return false;
  if (sourceText.includes(trimmed)) return true;

  const normQuote = stripPunctuationAndSpace(trimmed);
  if (normQuote.length < 6) return false;
  const normSource = stripPunctuationAndSpace(sourceText);
  if (normSource.includes(normQuote)) return true;

  // Tolerate quotes that include an ellipsis splitting two real snippets (e.g. "前半句...后半句")
  const fragments = trimmed
    .split(/\.{3,}|…+/)
    .map((f) => stripPunctuationAndSpace(f))
    .filter((f) => f.length >= 6);
  if (fragments.length >= 2) {
    return fragments.every((frag) => normSource.includes(frag));
  }

  return false;
}

function annotateIssues(
  issues: readonly EvidenceIssue[],
  corpus: string,
  priorContextCorpus?: string,
): EvidenceIssue[] {
  return issues.map((issue) => {
    const quoteVerified = verifyQuoteInText(issue.quote, corpus);
    const trimmedContext = issue.contextQuote?.trim();
    const hasContextQuote = Boolean(trimmedContext);
    const contextQuoteVerified =
      hasContextQuote && priorContextCorpus
        ? verifyQuoteInText(trimmedContext!, priorContextCorpus)
        : undefined;
    return {
      ...issue,
      contextQuote: hasContextQuote ? trimmedContext : undefined,
      quoteVerified,
      ...(contextQuoteVerified !== undefined ? { contextQuoteVerified } : {}),
    };
  });
}

export function verifyL2Evidence(options: {
  readonly chapterText: string;
  readonly priorContextText?: string;
  readonly retention: RetentionPassResult;
  readonly logic: LogicPassResult;
  readonly prose: ProsePassResult;
  readonly editorial: EditorialVerdictPassResult;
}): {
  readonly retention: RetentionPassResult;
  readonly logic: LogicPassResult;
  readonly prose: ProsePassResult;
  readonly editorial: EditorialVerdictPassResult;
  readonly evidenceStats: {
    readonly totalCitations: number;
    readonly verifiedCitations: number;
    readonly verificationRate: number;
  };
} {
  const { chapterText, priorContextText } = options;

  const retention: RetentionPassResult = {
    ...options.retention,
    dropOffRisks: annotateIssues(options.retention.dropOffRisks, chapterText),
  };

  const logic: LogicPassResult = {
    ...options.logic,
    issues: annotateIssues(options.logic.issues, chapterText, priorContextText),
  };

  const prose: ProsePassResult = {
    ...options.prose,
    issues: annotateIssues(options.prose.issues, chapterText),
  };

  const editorial: EditorialVerdictPassResult = {
    ...options.editorial,
    topFixes: options.editorial.topFixes.map((fix) => ({
      ...fix,
      quoteVerified: verifyQuoteInText(fix.quote, chapterText),
    })),
    preserveHighlights: options.editorial.preserveHighlights.map((hl) => ({
      ...hl,
      quoteVerified: verifyQuoteInText(hl.quote, chapterText),
    })),
  };

  const allChecks: boolean[] = [
    ...retention.dropOffRisks.map((i) => Boolean(i.quoteVerified)),
    ...logic.issues.map((i) => Boolean(i.quoteVerified)),
    ...logic.issues
      .filter((i) => i.contextQuoteVerified !== undefined)
      .map((i) => Boolean(i.contextQuoteVerified)),
    ...prose.issues.map((i) => Boolean(i.quoteVerified)),
    ...editorial.topFixes.map((i) => Boolean(i.quoteVerified)),
    ...editorial.preserveHighlights.map((i) => Boolean(i.quoteVerified)),
  ];

  const totalCitations = allChecks.length;
  const verifiedCitations = allChecks.filter(Boolean).length;
  const verificationRate =
    totalCitations > 0 ? Math.round((verifiedCitations / totalCitations) * 10000) / 10000 : 1;

  return {
    retention,
    logic,
    prose,
    editorial,
    evidenceStats: {
      totalCitations,
      verifiedCitations,
      verificationRate,
    },
  };
}
