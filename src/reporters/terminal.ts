import type { BlindCompareResult, BookEvaluationResult, ChapterEvaluationResult } from "../types.js";
import { formatChapterHeading } from "./markdown.js";

const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
};

function colorStatus(status: string): string {
  if (status === "PASS") return `${ANSI.green}${ANSI.bold}PASS${ANSI.reset}`;
  if (status === "REVISE") return `${ANSI.yellow}${ANSI.bold}REVISE${ANSI.reset}`;
  return `${ANSI.red}${ANSI.bold}REJECT${ANSI.reset}`;
}

export function renderChapterTerminal(result: ChapterEvaluationResult, savedDir?: string): string {
  const { chapter, l1, l2, verdict } = result;
  const title = formatChapterHeading(chapter.bookTitle, chapter.chapterNumber, chapter.chapterTitle);

  const lines: string[] = [
    "",
    `${ANSI.cyan}${ANSI.bold}═══════════════════════════════════════════════════════════${ANSI.reset}`,
    `${ANSI.bold}小说单章质量验收${ANSI.reset}  ${title}`,
    `档位: ${result.profileId} (${result.profileName}) | 模式: ${result.mode} | 字数: ${l1.readability.zhCharCount}`,
    `${ANSI.cyan}───────────────────────────────────────────────────────────${ANSI.reset}`,
    `结论: ${colorStatus(verdict.status)}   综合分: ${ANSI.bold}${verdict.overallScore} / 10${ANSI.reset}   严重:${verdict.severeIssueCount} 中度:${verdict.mediumIssueCount} 轻微:${verdict.mildIssueCount}`,
    `维度: 追读=${verdict.dimensions.retention ?? "-"}  逻辑=${verdict.dimensions.logic ?? "-"}  文采=${verdict.dimensions.prose ?? "-"}  L1机审=${verdict.dimensions.craftL1} (AI味=${l1.noai.totalScore}/${l1.noai.level})`,
    `理由: ${verdict.reasons.join("；")}`,
  ];

  if (l2) {
    lines.push(`${ANSI.cyan}───────────────────────────────────────────────────────────${ANSI.reset}`);
    lines.push(`${ANSI.bold}总编摘要:${ANSI.reset} ${l2.editorial.summary}`);
    lines.push(`${ANSI.bold}下章期待:${ANSI.reset} ${l2.editorial.readerExpectationNextChapter}`);
    lines.push(
      `引用核实: ${l2.evidenceStats.verifiedCitations}/${l2.evidenceStats.totalCitations} (${(l2.evidenceStats.verificationRate * 100).toFixed(0)}%) | Token: ${l2.totalUsage.totalTokens} | 耗时: ${(l2.totalUsage.durationMs / 1000).toFixed(1)}s`,
    );
    if (l2.editorial.topFixes.length > 0) {
      lines.push(`${ANSI.bold}Top 必改项:${ANSI.reset}`);
      for (const fix of [...l2.editorial.topFixes].sort((a, b) => a.priority - b.priority)) {
        const tag = fix.quoteVerified ? "✓" : "!";
        lines.push(`  ${fix.priority}. [${fix.severity}/${fix.dimension}] ${fix.title} (引用${tag})`);
        lines.push(`     「${fix.quote}」 -> ${fix.action}`);
      }
    }
    if (l2.editorial.preserveHighlights.length > 0) {
      lines.push(`${ANSI.bold}必须保留亮点:${ANSI.reset}`);
      for (const hl of l2.editorial.preserveHighlights) {
        lines.push(`  ★ 「${hl.quote}」 — ${hl.reason}`);
      }
    }
  } else if (l1.issues.length > 0) {
    lines.push(`${ANSI.bold}L1 检出项:${ANSI.reset}`);
    for (const iss of l1.issues.slice(0, 8)) {
      lines.push(`  - [${iss.severity}] ${iss.message}`);
    }
  }

  if (savedDir) {
    lines.push(`${ANSI.dim}报告已落盘: ${savedDir}${ANSI.reset}`);
  }
  lines.push(`${ANSI.cyan}${ANSI.bold}═══════════════════════════════════════════════════════════${ANSI.reset}`);
  return lines.join("\n");
}

export function renderCompareTerminal(result: BlindCompareResult, savedDir?: string): string {
  const [r1, r2] = result.rounds;
  const lines = [
    "",
    `${ANSI.cyan}${ANSI.bold}═══════════════════════════════════════════════════════════${ANSI.reset}`,
    `${ANSI.bold}双盲对比验收${ANSI.reset}  V1(${result.v1Label}) vs V2(${result.v2Label})`,
    `最终胜者: ${ANSI.bold}${result.finalWinner}${ANSI.reset} (双序一致: ${result.consistentAcrossOrders ? "是" : "否"})`,
    `Round1 (A=V1,B=V2): 综合=${r1.winnerVersion} | 追读=${r1.retentionWinner} 逻辑=${r1.logicWinner} 文采=${r1.proseWinner}`,
    `Round2 (A=V2,B=V1): 综合=${r2.winnerVersion} | 追读=${r2.retentionWinner} 逻辑=${r2.logicWinner} 文采=${r2.proseWinner}`,
    `L1 对比: 分数 ${result.v1L1.score} -> ${result.v2L1.score} | AI味 ${result.v1L1.noai.totalScore} -> ${result.v2L1.noai.totalScore} | 字数 ${result.v1L1.readability.zhCharCount} -> ${result.v2L1.readability.zhCharCount}`,
    `结论: ${result.summary}`,
    savedDir ? `${ANSI.dim}报告已落盘: ${savedDir}${ANSI.reset}` : "",
    `${ANSI.cyan}${ANSI.bold}═══════════════════════════════════════════════════════════${ANSI.reset}`,
  ].filter(Boolean);
  return lines.join("\n");
}

export function renderBookTerminal(result: BookEvaluationResult, savedDir?: string): string {
  const lines = [
    "",
    `${ANSI.cyan}${ANSI.bold}═══════════════════════════════════════════════════════════${ANSI.reset}`,
    `${ANSI.bold}整书体检汇总${ANSI.reset}  《${result.bookTitle}》 (${result.chapterCount} 章, 模式: ${result.mode})`,
    `通过情况: PASS=${result.passCount}  REVISE=${result.reviseCount}  REJECT=${result.rejectCount}`,
    `均值: 综合=${result.averages.overall} | 追读=${result.averages.retention ?? "-"} 逻辑=${result.averages.logic ?? "-"} 文采=${result.averages.prose ?? "-"} L1=${result.averages.craftL1} | AI味=${result.averages.noaiScore} | 均字数=${result.averages.zhCharCount}`,
    `${ANSI.cyan}───────────────────────────────────────────────────────────${ANSI.reset}`,
    ...result.chapters.map((c) => {
      const cleanTitle = c.chapter.chapterTitle.replace(/^第\s*\d+\s*章\s*/, "");
      return `  第${String(c.chapter.chapterNumber ?? 0).padStart(3, "0")}章 ${cleanTitle.padEnd(14, " ")} | ${String(c.l1.readability.zhCharCount).padStart(4, " ")}字 | AI味:${String(c.l1.noai.totalScore).padStart(5, " ")} | 总分:${String(c.verdict.overallScore).padStart(4, " ")} | ${colorStatus(c.verdict.status)}`;
    }),
    savedDir ? `${ANSI.dim}报告已落盘: ${savedDir}${ANSI.reset}` : "",
    `${ANSI.cyan}${ANSI.bold}═══════════════════════════════════════════════════════════${ANSI.reset}`,
  ].filter(Boolean);
  return lines.join("\n");
}
