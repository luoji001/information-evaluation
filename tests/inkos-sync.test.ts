import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadNoAiLexicon, loadRubricProfile, REPO_ROOT } from "../src/config/loader.js";
import { runCalibration } from "../src/pipeline/calibrate.js";
import { evaluateBook } from "../src/pipeline/evaluate-book.js";
import { computeContentSha256 } from "../src/pipeline/evaluate-chapter.js";
import {
  resolveInkosEvaluationDir,
  syncArcEvaluationToInkos,
  syncBookEvaluationToInkos,
  syncChapterEvaluationToInkos,
  syncCompareEvaluationToInkos,
} from "../src/reporters/inkos-sync.js";
import type {
  ArcEvaluationResult,
  BlindCompareResult,
  BookEvaluationResult,
  ChapterEvaluationResult,
  L1Report,
} from "../src/types.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function sampleL1(): L1Report {
  return {
    score: 9.17,
    readability: {
      zhCharCount: 4800,
      nonWhitespaceChars: 4800,
      paragraphCount: 60,
      sentenceCount: 150,
      avgParagraphChars: 80,
      maxParagraphChars: 210,
      longParagraphCount: 0,
      longParagraphRatio: 0,
      paragraphLengthStdDev: 40,
      avgSentenceChars: 30,
      sentenceLengthStdDev: 15,
      dialogueCharCount: 1400,
      dialogueRatio: 0.29,
      openingHasSignal: true,
      endingLooksClosed: false,
    },
    noai: {
      totalScore: 2.0,
      level: "清爽",
      dimensions: {
        cliche: { score: 0, hits: [], detail: "" },
        stock: { score: 0, hits: [], detail: "" },
        emotion: { score: 0, hits: [], detail: "" },
        template: { score: 0, hits: [], detail: "" },
        structure: { score: 0, hits: [], detail: "" },
        dilution: { score: 0, hits: [], detail: "" },
        formula: { score: 0, hits: [], detail: "" },
        defaultword: { score: 0, hits: [], detail: "" },
        dialogueMechanical: { score: 0, hits: [], detail: "" },
      },
    },
    repetition: {
      intraRepeatRatio: 0,
      crossRepeatRatio: 0,
      repeatedSamples: [],
      maxParagraphBigramJaccard: 0.1,
    },
    rules: {
      forbiddenHits: [],
      placeholderHits: [],
      truncatedEnding: false,
    },
    issues: [
      {
        code: "word_count_severely_over",
        category: "readability",
        severity: "medium",
        message: "单章严重超长（4800 字，上限 3300 字）",
        suggestion: "压实篇幅至 3300 字内",
      },
    ],
  };
}

function sampleChapterResult(chapterNumber: number): ChapterEvaluationResult {
  return {
    runId: `chapter-test-${chapterNumber}`,
    createdAt: "2026-12-25T06:00:00.000Z",
    mode: "full",
    profileId: "tomato-scifi",
    profileName: "番茄近未来硬核科幻",
    chapter: {
      bookId: "高墙与蜂群",
      bookTitle: "高墙与蜂群",
      genre: "近未来硬核科幻",
      chapterNumber,
      chapterTitle: `第${chapterNumber}章 测试`,
      sourcePath: `/tmp/ch${chapterNumber}.md`,
      wordCountMin: 2400,
      wordCountTarget: 2800,
      wordCountMax: 3300,
    },
    l1: sampleL1(),
    l2: {
      retention: {
        scores: { openingHook: 8, midProgression: 7.5, climaxAndPayoff: 8, cliffhanger: 7, overall: 7.6 },
        summary: "追读不错",
        strengths: ["节奏紧凑"],
        dropOffRisks: [],
      },
      logic: {
        scores: { causality: 8, characterMotivation: 8, worldAndContinuity: 6, intelligenceConsistency: 8, overall: 7.5 },
        summary: "存在一处吃书",
        verifiedFactsChecked: ["时差正确"],
        issues: [],
      },
      prose: {
        scores: { visualShowing: 7, dialogueVividness: 7, rhythmAndFlow: 7.5, antiSlopAuthenticity: 7.5, overall: 7.2 },
        styleTags: ["利落"],
        summary: "整体清爽",
        standoutLines: [],
        issues: [],
      },
      editorial: {
        summary: "需要修复吃书并瘦身",
        readerExpectationNextChapter: "看浦东盲测现场",
        topFixes: [
          {
            priority: 1,
            dimension: "logic",
            severity: "severe",
            title: "修复匿名穿帮",
            quote: "你们昨晚在海外闹出的动静",
            quoteVerified: true,
            action: "改为泛指行业传闻",
          },
        ],
        preserveHighlights: [
          {
            quote: "把硬件密钥扣在桌面上",
            quoteVerified: true,
            reason: "压迫感极强",
          },
        ],
      },
      evidenceStats: { totalCitations: 2, verifiedCitations: 2, verificationRate: 1 },
      usageByPass: {},
      totalUsage: { promptTokens: 1000, completionTokens: 200, totalTokens: 1200, durationMs: 3000 },
    },
    verdict: {
      status: "REVISE",
      exitCode: 2,
      overallScore: 7.5,
      dimensions: { retention: 7.6, logic: 7.5, prose: 7.2, craftL1: 9.17 },
      severeIssueCount: 1,
      mediumIssueCount: 1,
      mildIssueCount: 0,
      reasons: ["存在 1 项严重问题需修复后放行"],
    },
  };
}

describe("InkOS sidecar evaluation sync", () => {
  it("writes chapter json, full report, revise-brief, and latest pointer under .inkos/evaluations/<bookId>", () => {
    const inkosDir = mkdtempSync(join(tmpdir(), "inkos-sync-test-"));
    tempDirs.push(inkosDir);

    const synced = syncChapterEvaluationToInkos({
      inkosDir,
      bookId: "高墙与蜂群",
      result: sampleChapterResult(3),
    });

    expect(synced.baseDir).toBe(resolveInkosEvaluationDir(inkosDir, "高墙与蜂群"));
    expect(existsSync(synced.jsonPath)).toBe(true);
    expect(existsSync(synced.mdPath)).toBe(true);
    expect(existsSync(synced.reviseBriefPath)).toBe(true);
    expect(existsSync(synced.latestPointerPath)).toBe(true);

    const brief = readFileSync(synced.reviseBriefPath, "utf-8");
    expect(brief).toContain("修复匿名穿帮");
    expect(brief).toContain("把硬件密钥扣在桌面上");
    expect(brief).toContain("word_count_severely_over");
  });

  it("writes book-latest and per-chapter files when syncing whole book evaluation", () => {
    const inkosDir = mkdtempSync(join(tmpdir(), "inkos-book-sync-test-"));
    tempDirs.push(inkosDir);

    const bookRes: BookEvaluationResult = {
      runId: "book-test-1",
      createdAt: "2026-12-25T06:00:00.000Z",
      mode: "full",
      profileId: "tomato-scifi",
      bookId: "高墙与蜂群",
      bookTitle: "高墙与蜂群",
      chapterCount: 2,
      passCount: 0,
      reviseCount: 2,
      rejectCount: 0,
      averages: {
        overall: 7.5,
        craftL1: 9.17,
        retention: 7.6,
        logic: 7.5,
        prose: 7.2,
        noaiScore: 2,
        zhCharCount: 4800,
      },
      chapters: [sampleChapterResult(1), sampleChapterResult(2)],
      topRecurringIssues: [],
    };

    const synced = syncBookEvaluationToInkos({ inkosDir, bookId: "高墙与蜂群", result: bookRes });
    expect(existsSync(synced.bookJsonPath)).toBe(true);
    expect(existsSync(synced.bookMdPath)).toBe(true);
    expect(existsSync(join(synced.baseDir, "chapters", "0001.revise-brief.md"))).toBe(true);
    expect(existsSync(join(synced.baseDir, "chapters", "0002.revise-brief.md"))).toBe(true);
  });

  it("writes comparison sidecar files under comparisons/", () => {
    const inkosDir = mkdtempSync(join(tmpdir(), "inkos-cmp-sync-test-"));
    tempDirs.push(inkosDir);

    const cmp: BlindCompareResult = {
      runId: "compare-test-1",
      createdAt: "2026-12-25T06:00:00.000Z",
      profileId: "tomato-scifi",
      v1Label: "v1",
      v2Label: "v2",
      v1L1: sampleL1(),
      v2L1: sampleL1(),
      rounds: [
        {
          order: "V1_FIRST",
          winnerSlot: "B",
          winnerVersion: "V2",
          retentionWinner: "V2",
          logicWinner: "V2",
          proseWinner: "V2",
          reasoning: "v2 better",
          v1Strengths: [],
          v2Strengths: ["更紧凑"],
          usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20, cacheReadTokens: 0, durationMs: 100, model: "m", provider: "agy" },
        },
        {
          order: "V2_FIRST",
          winnerSlot: "A",
          winnerVersion: "V2",
          retentionWinner: "V2",
          logicWinner: "V2",
          proseWinner: "V2",
          reasoning: "v2 better",
          v1Strengths: [],
          v2Strengths: ["更紧凑"],
          usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20, cacheReadTokens: 0, durationMs: 100, model: "m", provider: "agy" },
        },
      ],
      finalWinner: "V2",
      consistentAcrossOrders: true,
      summary: "V2 胜出",
      totalUsage: { promptTokens: 20, completionTokens: 20, totalTokens: 40, durationMs: 200 },
    };

    const synced = syncCompareEvaluationToInkos({
      inkosDir,
      bookId: "高墙与蜂群",
      chapterNumber: 3,
      result: cmp,
    });
    expect(existsSync(synced.jsonPath)).toBe(true);
    expect(existsSync(synced.mdPath)).toBe(true);
  });

  it("writes arc-latest, arc-steering-latest.md, and cooldown-motifs.json under .inkos/evaluations/<bookId>", () => {
    const inkosDir = mkdtempSync(join(tmpdir(), "inkos-arc-sync-test-"));
    tempDirs.push(inkosDir);

    const arc: ArcEvaluationResult = {
      runId: "arc-test-1",
      createdAt: "2026-12-26T10:00:00.000Z",
      mode: "full",
      profileId: "tomato-scifi",
      bookId: "高墙与蜂群",
      bookTitle: "算力破壁：从十分之一成本开始",
      fromChapter: 8,
      toChapter: 13,
      windowSize: 6,
      fatigue: {
        windowSize: 6,
        overusedMotifs: [],
        cooldownMotifs: ["保温杯/凉盒饭", "屏幕全绿"],
        starvedPrimaryRoles: [
          { name: "伊莱亚斯·万斯", tier: "primary", lastSeenChapter: 3, chaptersSinceLastSeen: 10 },
        ],
        stalledHooks: [],
        consecutiveHighTensionChapters: 6,
      },
      audit: {
        scores: {
          structureVariety: 5.5,
          castAndThreadBalance: 5.0,
          stakesAndCost: 6.0,
          pacingBreathing: 5.2,
          foreshadowingReadiness: 5.8,
          overall: 5.5,
        },
        summary: "近六章连续在三号楼盲测循环，亟需换轨变奏。",
        mustKeepStrengths: ["大白话技术转译与电费账本压迫感"],
        macroIssues: [],
        nextChapterDirectives: ["跳出三号楼考场，转入真实海外云断供商战并召回万斯视角"],
        cooldownMotifs: ["热敏纸"],
      },
      steeringBrief: "# 写前弧光纠偏单\n\n## 1. 必须保持的亮点\n- 大白话比喻\n",
    };

    const synced = syncArcEvaluationToInkos({
      inkosDir,
      bookId: "高墙与蜂群",
      result: arc,
    });

    expect(existsSync(synced.jsonPath)).toBe(true);
    expect(existsSync(synced.mdPath)).toBe(true);
    expect(existsSync(synced.steeringBriefPath)).toBe(true);
    expect(existsSync(synced.cooldownMotifsPath)).toBe(true);

    const cooldown = JSON.parse(readFileSync(synced.cooldownMotifsPath, "utf-8")) as {
      cooldownMotifs: string[];
      appliesToChapters: number[];
    };
    expect(cooldown.cooldownMotifs).toContain("热敏纸");
    expect(cooldown.cooldownMotifs).toContain("屏幕全绿");
    expect(cooldown.appliesToChapters).toEqual([14, 16]);
  });

  it("auto-rolls up book-latest.json and book-latest.md whenever chapters are synced individually", () => {
    const inkosDir = mkdtempSync(join(tmpdir(), "inkos-rollup-test-"));
    tempDirs.push(inkosDir);

    syncChapterEvaluationToInkos({ inkosDir, bookId: "高墙与蜂群", result: sampleChapterResult(1) });
    const second = syncChapterEvaluationToInkos({ inkosDir, bookId: "高墙与蜂群", result: sampleChapterResult(2) });

    expect(second.bookRollupJsonPath).toBeDefined();
    expect(existsSync(second.bookRollupJsonPath!)).toBe(true);
    expect(existsSync(second.bookRollupMdPath!)).toBe(true);

    const bookJson = JSON.parse(readFileSync(second.bookRollupJsonPath!, "utf-8")) as BookEvaluationResult;
    expect(bookJson.chapterCount).toBe(2);
    expect(bookJson.chapters.map((c) => c.chapter.chapterNumber)).toEqual([1, 2]);
  });

  it("reuses cached chapter evaluations in incremental book mode with zero LLM calls when content hash matches", async () => {
    const inkosDir = mkdtempSync(join(tmpdir(), "inkos-inc-test-"));
    tempDirs.push(inkosDir);
    const body = "正文内容不变，用于验证增量缓存复用。".repeat(30);
    const srcPath = join(inkosDir, "0001.md");
    writeFileSync(srcPath, body, "utf-8");

    const cached = {
      ...sampleChapterResult(1),
      contentSha256: computeContentSha256(body),
      chapter: { ...sampleChapterResult(1).chapter, sourcePath: srcPath },
    };
    const synced = syncChapterEvaluationToInkos({ inkosDir, bookId: "高墙与蜂群", result: cached });

    const profile = loadRubricProfile("tomato-scifi");
    const lexicon = loadNoAiLexicon();
    const bookRes = await evaluateBook({
      bookId: "高墙与蜂群",
      bookTitle: "高墙与蜂群",
      chapters: [{ adapter: "inkos", meta: cached.chapter, content: body }],
      profile,
      lexicon,
      mode: "full", // Notice: no LLM client passed! If cache wasn't hit, evaluateBook would throw!
      incremental: true,
      cacheDir: join(synced.baseDir, "chapters"),
      includeArcAudit: false,
    });

    expect(bookRes.chapterCount).toBe(1);
    expect(bookRes.chapters[0]?.fromCache).toBe(true);
    expect(bookRes.chapters[0]?.runId).toBe(cached.runId);
  });

  it("passes the built-in L1 golden calibration manifest", async () => {
    const report = await runCalibration({
      manifestPath: join(REPO_ROOT, "datasets/golden/manifest.l1.json"),
      mode: "l1-only",
    });
    expect(report.passed).toBe(true);
    expect(report.scoreSpread).toBeGreaterThanOrEqual(3.5);
  });
});
