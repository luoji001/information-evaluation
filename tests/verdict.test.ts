import { describe, expect, it } from "vitest";
import { resolveBlindFinalWinner } from "../src/compare/blind-compare.js";
import { loadRubricProfile, resolveRuntimeLlmConfig } from "../src/config/loader.js";
import { verifyL2Evidence, verifyQuoteInText } from "../src/judges/evidence.js";
import { computeFinalVerdict } from "../src/pipeline/verdict.js";
import type { L1Report, L2Report } from "../src/types.js";

const profile = loadRubricProfile("tomato-scifi");

function mockL1(overrides?: Partial<L1Report>): L1Report {
  return {
    score: 9.0,
    readability: {
      zhCharCount: 2800,
      nonWhitespaceChars: 2800,
      paragraphCount: 40,
      sentenceCount: 110,
      avgParagraphChars: 70,
      maxParagraphChars: 160,
      longParagraphCount: 0,
      longParagraphRatio: 0,
      paragraphLengthStdDev: 35,
      avgSentenceChars: 25,
      sentenceLengthStdDev: 14,
      dialogueCharCount: 800,
      dialogueRatio: 0.28,
      openingHasSignal: true,
      endingLooksClosed: false,
    },
    noai: {
      totalScore: 15,
      level: "清爽",
      dimensions: {
        cliche: { score: 0, hits: [], detail: "" },
        stock: { score: 10, hits: [], detail: "" },
        emotion: { score: 0, hits: [], detail: "" },
        template: { score: 10, hits: [], detail: "" },
        structure: { score: 0, hits: [], detail: "" },
        dilution: { score: 15, hits: [], detail: "" },
        formula: { score: 0, hits: [], detail: "" },
        defaultword: { score: 0, hits: [], detail: "" },
        dialogueMechanical: { score: 10, hits: [], detail: "" },
      },
    },
    repetition: {
      intraRepeatRatio: 0.01,
      crossRepeatRatio: 0.01,
      repeatedSamples: [],
      maxParagraphBigramJaccard: 0.12,
    },
    rules: {
      forbiddenHits: [],
      placeholderHits: [],
      truncatedEnding: false,
    },
    issues: [],
    ...overrides,
  };
}

function mockL2(
  scores: { retention: number; logic: number; prose: number; freshness?: number },
  severeLogic = false,
): L2Report {
  return {
    retention: {
      scores: {
        openingHook: scores.retention,
        midProgression: scores.retention,
        climaxAndPayoff: scores.retention,
        cliffhanger: scores.retention,
        freshnessAndVariation: scores.freshness ?? scores.retention,
        overall: scores.retention,
      },
      summary: "ok",
      strengths: ["强开篇"],
      dropOffRisks: [],
    },
    logic: {
      scores: {
        causality: scores.logic,
        characterMotivation: scores.logic,
        worldAndContinuity: scores.logic,
        intelligenceConsistency: scores.logic,
        overall: scores.logic,
      },
      summary: "ok",
      verifiedFactsChecked: ["时差准确"],
      issues: severeLogic
        ? [
            {
              severity: "severe",
              title: "时间线硬冲突",
              quote: "昨天明明死掉的配角今天又来敲门",
              quoteVerified: true,
              explanation: "吃书",
              fixSuggestion: "删去",
            },
          ]
        : [],
    },
    prose: {
      scores: {
        visualShowing: scores.prose,
        dialogueVividness: scores.prose,
        rhythmAndFlow: scores.prose,
        antiSlopAuthenticity: scores.prose,
        overall: scores.prose,
      },
      styleTags: ["利落"],
      summary: "ok",
      standoutLines: [],
      issues: [],
    },
    editorial: {
      summary: "ok",
      readerExpectationNextChapter: "看反杀",
      topFixes: [],
      preserveHighlights: [],
    },
    evidenceStats: { totalCitations: 0, verifiedCitations: 0, verificationRate: 1 },
    usageByPass: {},
    totalUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, durationMs: 0 },
  };
}

describe("Evidence verification", () => {
  it("matches exact and punctuation-normalized quotes and rejects hallucinations", () => {
    const text = "陈屿把电费账单拍在桌上，指着红框里的数字说：“一小时两千块，咱烧不起。”";
    expect(verifyQuoteInText("陈屿把电费账单拍在桌上", text)).toBe(true);
    expect(verifyQuoteInText("一小时两千块咱烧不起", text)).toBe(true);
    expect(verifyQuoteInText("陈屿把电费账单拍在桌上...一小时两千块", text)).toBe(true);
    expect(verifyQuoteInText("完全编造出来的一段话", text)).toBe(false);
  });
});

describe("Deterministic final verdict gate", () => {
  it("returns PASS when scores exceed threshold and zero severe issues", () => {
    const v = computeFinalVerdict({
      profile,
      l1: mockL1(),
      l2: mockL2({ retention: 8.2, logic: 8.0, prose: 7.8 }),
    });
    expect(v.status).toBe("PASS");
    expect(v.exitCode).toBe(0);
    expect(v.overallScore).toBeGreaterThan(7.8);
  });

  it("downgrades to REVISE when a verified severe issue exists even with high scores", () => {
    const v = computeFinalVerdict({
      profile,
      l1: mockL1(),
      l2: mockL2({ retention: 8.2, logic: 8.0, prose: 7.8 }, true),
    });
    expect(v.status).toBe("REVISE");
    expect(v.exitCode).toBe(2);
    expect(v.severeIssueCount).toBe(1);
  });

  it("returns REJECT when a core dimension collapses below minimum floor", () => {
    const v = computeFinalVerdict({
      profile,
      l1: mockL1(),
      l2: mockL2({ retention: 7.5, logic: 3.8, prose: 7.5 }),
    });
    expect(v.status).toBe("REJECT");
    expect(v.exitCode).toBe(3);
  });

  it("downgrades to REVISE when cross-chapter freshnessAndVariation drops below 5.5 even with high overall score", () => {
    const v = computeFinalVerdict({
      profile,
      l1: mockL1(),
      l2: mockL2({ retention: 7.8, logic: 8.2, prose: 7.8, freshness: 4.8 }),
    });
    expect(v.status).toBe("REVISE");
    expect(v.exitCode).toBe(2);
    expect(v.reasons.some((r) => r.includes("跨章新鲜度"))).toBe(true);
  });
});

describe("Blind A/B order consistency", () => {
  it("confirms consistent winner when both orders agree", () => {
    const res = resolveBlindFinalWinner("V2", "V2");
    expect(res.finalWinner).toBe("V2");
    expect(res.consistent).toBe(true);
  });

  it("flags INCONSISTENT when order reversal flips winner (position bias)", () => {
    const res = resolveBlindFinalWinner("V1", "V2");
    expect(res.finalWinner).toBe("INCONSISTENT");
    expect(res.consistent).toBe(false);
  });
});

describe("Calibrated verdict gates & cross-chapter evidence", () => {
  it("downgrades PASS to REVISE when verified medium issues exceed maxMediumIssuesForPass", () => {
    const l2 = mockL2({ retention: 8.1, logic: 8.0, prose: 7.9 });
    const manyMediums = Array.from({ length: 5 }, (_, idx) => ({
      severity: "medium" as const,
      title: `中度问题${idx + 1}`,
      quote: "真实正文片段示例",
      quoteVerified: true,
      explanation: "存在明显节奏或逻辑瑕疵",
      fixSuggestion: "精简重写",
    }));
    const v = computeFinalVerdict({
      profile,
      l1: mockL1(),
      l2: {
        ...l2,
        retention: { ...l2.retention, dropOffRisks: manyMediums },
      },
    });
    expect(v.status).toBe("REVISE");
    expect(v.exitCode).toBe(2);
    expect(v.mediumIssueCount).toBe(5);
  });

  it("downgrades PASS to REVISE when severe word count overrun exists", () => {
    const l1Over = mockL1({
      issues: [
        {
          code: "word_count_severely_over",
          category: "readability",
          severity: "medium",
          message: "单章严重超长（5291 字，上限 3300 字）",
        },
      ],
    });
    const v = computeFinalVerdict({
      profile,
      l1: l1Over,
      l2: mockL2({ retention: 8.2, logic: 8.3, prose: 7.6 }),
    });
    expect(v.status).toBe("REVISE");
    expect(v.reasons.some((r) => r.includes("字数严重超出"))).toBe(true);
  });

  it("verifies Pass 2 cross-chapter contextQuote against priorContextText", () => {
    const l2 = mockL2({ retention: 8, logic: 7, prose: 8 });
    const verified = verifyL2Evidence({
      chapterText: "陈屿说：“昨晚已经把双盲脚本发出去了。”",
      priorContextText: "第1章摘要：上海清晨05:35经匿名跳板发出双盲审计包，剥离了星火内部特征。",
      retention: l2.retention,
      logic: {
        ...l2.logic,
        issues: [
          {
            severity: "severe",
            title: "匿名发包时间口径冲突",
            quote: "昨晚已经把双盲脚本发出去了",
            contextQuote: "上海清晨05:35经匿名跳板发出双盲审计包",
            explanation: "时间与匿名口径打架",
            fixSuggestion: "修正时间表述",
          },
        ],
      },
      prose: l2.prose,
      editorial: l2.editorial,
    });
    expect(verified.logic.issues[0]?.quoteVerified).toBe(true);
    expect(verified.logic.issues[0]?.contextQuoteVerified).toBe(true);
    expect(verified.evidenceStats.verifiedCitations).toBe(2);
  });

  it("routes cross-family preset to Claude for retention/prose and Gemini for logic/arc on agy", () => {
    const cfg = resolveRuntimeLlmConfig({ provider: "agy", preset: "cross-family" });
    expect(cfg.preset).toBe("cross-family");
    expect(cfg.passModels.retention).toContain("claude");
    expect(cfg.passModels.prose).toContain("claude");
    expect(cfg.passModels.logic).toContain("gemini");
    expect(cfg.passModels.arc).toContain("gemini");
  });
});
