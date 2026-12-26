import type { L1Issue, PreviousChapterSnippet, RepetitionMetrics, RubricProfile } from "../types.js";
import { buildCharBigrams, buildCharShingles, jaccardSimilarity, round2, splitParagraphs } from "./text-utils.js";

export function analyzeRepetition(
  content: string,
  previousChapters: readonly PreviousChapterSnippet[],
  profile: RubricProfile,
): { metrics: RepetitionMetrics; issues: L1Issue[] } {
  const issues: L1Issue[] = [];
  const shingles = buildCharShingles(content, 8);
  const counts = new Map<string, number>();
  for (const s of shingles) {
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }

  let duplicatePositions = 0;
  const repeatedSamples: string[] = [];
  const seenSample = new Set<string>();
  for (const [shingle, count] of counts.entries()) {
    if (count > 1) {
      duplicatePositions += count - 1;
      if (repeatedSamples.length < 8 && !seenSample.has(shingle)) {
        // Avoid dumping overlapping consecutive shingles
        if (!repeatedSamples.some((prev) => prev.includes(shingle.slice(0, 5)) || shingle.includes(prev.slice(0, 5)))) {
          repeatedSamples.push(shingle);
          seenSample.add(shingle);
        }
      }
    }
  }
  const intraRepeatRatio = shingles.length > 0 ? duplicatePositions / shingles.length : 0;

  // Cross-chapter overlap against recent 3 chapters (preserve calibrated 8-gram window even if adapter loads more)
  const prevShingleSet = new Set<string>();
  for (const prev of previousChapters.slice(-3)) {
    for (const s of buildCharShingles(prev.content, 8)) {
      prevShingleSet.add(s);
    }
  }
  let crossOverlap = 0;
  const crossSamples: string[] = [];
  if (prevShingleSet.size > 0) {
    for (const s of shingles) {
      if (prevShingleSet.has(s)) {
        crossOverlap += 1;
        if (
          crossSamples.length < 6 &&
          !crossSamples.some((prev) => prev.includes(s.slice(0, 5)) || s.includes(prev.slice(0, 5)))
        ) {
          crossSamples.push(s);
        }
      }
    }
  }
  const crossRepeatRatio = shingles.length > 0 ? crossOverlap / shingles.length : 0;

  // Paragraph-to-paragraph bigram Jaccard (detect filler/rephrased paragraphs)
  const paragraphs = splitParagraphs(content).filter((p) => p.length >= 40);
  const paraBigrams = paragraphs.map((p) => buildCharBigrams(p));
  let maxJaccard = 0;
  let worstPairQuote: string | undefined;
  for (let i = 0; i < paraBigrams.length; i += 1) {
    for (let j = i + 1; j < Math.min(paraBigrams.length, i + 8); j += 1) {
      const sim = jaccardSimilarity(paraBigrams[i]!, paraBigrams[j]!);
      if (sim > maxJaccard) {
        maxJaccard = sim;
        worstPairQuote = paragraphs[j]!.slice(0, 60);
      }
    }
  }

  const metrics: RepetitionMetrics = {
    intraRepeatRatio: round2(intraRepeatRatio),
    crossRepeatRatio: round2(crossRepeatRatio),
    repeatedSamples: [...crossSamples, ...repeatedSamples].slice(0, 8),
    maxParagraphBigramJaccard: round2(maxJaccard),
  };

  if (crossRepeatRatio > profile.thresholds.maxCrossRepeatRatio) {
    issues.push({
      code: "cross_chapter_repetition",
      category: "repetition",
      severity: crossRepeatRatio > profile.thresholds.maxCrossRepeatRatio * 2 ? "severe" : "medium",
      message: `与前文存在较高 8-gram 重复率（${round2(crossRepeatRatio * 100)}%，阈值 ${round2(profile.thresholds.maxCrossRepeatRatio * 100)}%），疑似前情复读或注水`,
      quote: crossSamples.slice(0, 4).join(" / ") || undefined,
      suggestion: "删去对前章已发生情节的重复复述，直接推进本章新变化。",
    });
  }

  if (intraRepeatRatio > 0.06) {
    issues.push({
      code: "intra_chapter_repetition",
      category: "repetition",
      severity: intraRepeatRatio > 0.12 ? "medium" : "mild",
      message: `章内 8-gram 复读率偏高（${round2(intraRepeatRatio * 100)}%）`,
      quote: repeatedSamples.slice(0, 4).join(" / ") || undefined,
      suggestion: "检查是否存在同一观点/设定在章内换汤不换药反复车轱辘。",
    });
  }

  if (maxJaccard >= 0.42) {
    issues.push({
      code: "paragraph_padding_similarity",
      category: "repetition",
      severity: maxJaccard >= 0.58 ? "medium" : "mild",
      message: `相邻段落高度语义/用词雷同（最高 bigram Jaccard = ${round2(maxJaccard)}），疑似注水改写`,
      quote: worstPairQuote,
      suggestion: "合并重复表达段落，保留信息密度更高的一处。",
    });
  }

  return { metrics, issues };
}
