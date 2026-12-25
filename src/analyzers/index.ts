import type { L1Report, LoadedChapter, NoAiLexicon, RubricProfile } from "../types.js";
import { analyzeNoAi } from "./noai.js";
import { analyzeReadability } from "./readability.js";
import { analyzeRepetition } from "./repetition.js";
import { analyzeRules } from "./rules.js";
import { clamp, round2 } from "./text-utils.js";

export function runL1Analysis(options: {
  readonly chapter: LoadedChapter;
  readonly profile: RubricProfile;
  readonly lexicon: NoAiLexicon;
  readonly extraForbiddenTerms?: readonly string[];
}): L1Report {
  const { chapter, profile, lexicon, extraForbiddenTerms } = options;

  const readabilityRes = analyzeReadability(chapter.content, profile, chapter.meta);
  const noaiRes = analyzeNoAi(chapter.content, lexicon);
  const repetitionRes = analyzeRepetition(
    chapter.content,
    chapter.storyContext?.previousChapters ?? [],
    profile,
  );
  const rulesRes = analyzeRules(chapter.content, lexicon, extraForbiddenTerms);

  const issues = [
    ...rulesRes.issues,
    ...repetitionRes.issues,
    ...noaiRes.issues,
    ...readabilityRes.issues,
  ];

  // Deterministic 0-10 L1 craft score starting from 10 and applying calibrated penalties.
  let score = 10.0;
  // NoAI penalty: 0..100 maps softly into 0..4.5 penalty
  score -= clamp((noaiRes.metrics.totalScore / 100) * 4.5, 0, 4.5);

  for (const issue of issues) {
    if (issue.category === "noai" && (issue.code === "noai_severe" || issue.code === "noai_moderate")) {
      continue; // Already accounted for by continuous NoAI curve
    }
    if (issue.severity === "severe") score -= 1.8;
    else if (issue.severity === "medium") score -= 0.75;
    else score -= 0.3;
  }

  return {
    score: round2(clamp(score, 0, 10)),
    readability: readabilityRes.metrics,
    noai: noaiRes.metrics,
    repetition: repetitionRes.metrics,
    rules: rulesRes.metrics,
    issues,
  };
}
