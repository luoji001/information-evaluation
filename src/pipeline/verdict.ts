import { resolveArcThresholds } from "../analyzers/arc-fatigue.js";
import { round2 } from "../analyzers/text-utils.js";
import type { FinalVerdict, L1Report, L2Report, RubricProfile, VerdictStatus } from "../types.js";

export function computeFinalVerdict(options: {
  readonly profile: RubricProfile;
  readonly l1: L1Report;
  readonly l2?: L2Report;
}): FinalVerdict {
  const { profile, l1, l2 } = options;
  const reasons: string[] = [];

  // Count L1 + verified/all L2 issues
  const l1Severe = l1.issues.filter((i) => i.severity === "severe").length;
  const l1Medium = l1.issues.filter((i) => i.severity === "medium").length;
  const l1Mild = l1.issues.filter((i) => i.severity === "mild").length;

  if (!l2) {
    // L1-only mode gate
    let status: VerdictStatus = "PASS";
    if (
      l1Severe > 0 ||
      l1.noai.totalScore > profile.thresholds.maxNoAiScoreForRevise ||
      l1.score < 5.0
    ) {
      status = "REJECT";
      if (l1Severe > 0) reasons.push(`L1 机审检出 ${l1Severe} 项严重硬伤`);
      if (l1.noai.totalScore > profile.thresholds.maxNoAiScoreForRevise) {
        reasons.push(`L1 去 AI 味得分 ${l1.noai.totalScore}/100 超过淘汰线 ${profile.thresholds.maxNoAiScoreForRevise}`);
      }
      if (l1.score < 5.0) reasons.push(`L1 综合机审分 ${l1.score} 低于 5.0`);
    } else if (
      l1Medium >= 2 ||
      l1.noai.totalScore > profile.thresholds.maxNoAiScoreForPass ||
      l1.score < 7.2
    ) {
      status = "REVISE";
      if (l1Medium >= 2) reasons.push(`L1 机审检出 ${l1Medium} 项中度问题`);
      if (l1.noai.totalScore > profile.thresholds.maxNoAiScoreForPass) {
        reasons.push(`L1 去 AI 味得分 ${l1.noai.totalScore}/100 高于放行阈值 ${profile.thresholds.maxNoAiScoreForPass}`);
      }
      if (l1.score < 7.2) reasons.push(`L1 综合机审分 ${l1.score} 低于放行阈值 7.2`);
    } else {
      reasons.push("L1 确定性机审全部达标（未运行 L2 大模型深评）");
    }

    return {
      status,
      exitCode: status === "PASS" ? 0 : status === "REVISE" ? 2 : 3,
      overallScore: l1.score,
      dimensions: {
        craftL1: l1.score,
      },
      severeIssueCount: l1Severe,
      mediumIssueCount: l1Medium,
      mildIssueCount: l1Mild,
      reasons,
    };
  }

  // Full L1 + L2 gate
  const retentionScore = round2(l2.retention.scores.overall);
  const logicScore = round2(l2.logic.scores.overall);
  const proseScore = round2(l2.prose.scores.overall);
  const craftL1Score = l1.score;

  const weightSum =
    profile.weights.retention +
    profile.weights.logic +
    profile.weights.prose +
    profile.weights.craftL1;

  const overallScore = round2(
    (retentionScore * profile.weights.retention +
      logicScore * profile.weights.logic +
      proseScore * profile.weights.prose +
      craftL1Score * profile.weights.craftL1) /
      (weightSum || 1),
  );

  // Only count L2 issues whose quote was verified (or if quoteVerified wasn't set, count conservatively)
  const l2AllIssues = [
    ...l2.retention.dropOffRisks,
    ...l2.logic.issues,
    ...l2.prose.issues,
  ];
  const verifiedL2Issues = l2AllIssues.filter((i) => i.quoteVerified !== false);
  const l2Severe = verifiedL2Issues.filter((i) => i.severity === "severe").length;
  const l2Medium = verifiedL2Issues.filter((i) => i.severity === "medium").length;
  const l2Mild = verifiedL2Issues.filter((i) => i.severity === "mild").length;

  const severeIssueCount = l1Severe + l2Severe;
  const mediumIssueCount = l1Medium + l2Medium;
  const mildIssueCount = l1Mild + l2Mild;

  const minDim = Math.min(retentionScore, logicScore, proseScore);

  let status: VerdictStatus = "PASS";

  // Check REJECT conditions first
  if (overallScore < profile.thresholds.reviseOverall) {
    status = "REJECT";
    reasons.push(`加权总分 ${overallScore} 低于淘汰线 ${profile.thresholds.reviseOverall}`);
  }
  if (minDim < profile.thresholds.minDimensionForRevise) {
    status = "REJECT";
    reasons.push(`存在严重短板维度（最低维 ${minDim} < ${profile.thresholds.minDimensionForRevise}）`);
  }
  if (severeIssueCount >= 2 || l1.rules.placeholderHits.length > 0 || l1.rules.truncatedEnding) {
    status = "REJECT";
    if (severeIssueCount >= 2) reasons.push(`存在 ${severeIssueCount} 项已核实严重问题`);
    if (l1.rules.placeholderHits.length > 0) reasons.push("正文残留占位符标记");
    if (l1.rules.truncatedEnding) reasons.push("章节末尾疑似截断");
  }
  if (l1.noai.totalScore > profile.thresholds.maxNoAiScoreForRevise) {
    status = "REJECT";
    reasons.push(`L1 结构性 AI 味过重（${l1.noai.totalScore}/100 > ${profile.thresholds.maxNoAiScoreForRevise}）`);
  }

  // Check REVISE conditions if not already REJECT
  const minFreshness = resolveArcThresholds(profile).minFreshnessForPass;
  const freshnessScore = l2.retention.scores.freshnessAndVariation;
  const maxMediumForPass = profile.thresholds.maxMediumIssuesForPass ?? 5;
  const blockSevereWordOverrun = profile.thresholds.blockSevereWordOverrun ?? true;
  const hasSevereWordOverrun = l1.issues.some((i) => i.code === "word_count_severely_over");

  if (status !== "REJECT") {
    if (overallScore < profile.thresholds.passOverall) {
      status = "REVISE";
      reasons.push(`加权总分 ${overallScore} 低于放行线 ${profile.thresholds.passOverall}`);
    }
    if (minDim < profile.thresholds.minDimensionForPass) {
      status = "REVISE";
      reasons.push(`存在待补齐短板维度（最低维 ${minDim} < ${profile.thresholds.minDimensionForPass}）`);
    }
    if (freshnessScore !== undefined && freshnessScore < minFreshness) {
      status = "REVISE";
      reasons.push(`跨章新鲜度与结构变奏不足（${round2(freshnessScore)} < ${minFreshness}），疑似连续套娃`);
    }
    if (severeIssueCount > profile.thresholds.maxSevereIssuesForPass) {
      status = "REVISE";
      reasons.push(`存在 ${severeIssueCount} 项严重问题需修复后放行`);
    }
    if (mediumIssueCount > maxMediumForPass) {
      status = "REVISE";
      reasons.push(`累计已核实中度问题过多（${mediumIssueCount} 项 > 上限 ${maxMediumForPass} 项），需定向精修后放行`);
    }
    if (l1Medium >= 2) {
      status = "REVISE";
      reasons.push(`L1 确定性机审检出 ${l1Medium} 项中度问题（防止与 L1-only 门禁倒挂）`);
    }
    if (blockSevereWordOverrun && hasSevereWordOverrun) {
      status = "REVISE";
      reasons.push(`单章字数严重超出上限（${l1.readability.zhCharCount} 字），需瘦身后放行`);
    }
    if (l1.noai.totalScore > profile.thresholds.maxNoAiScoreForPass) {
      status = "REVISE";
      reasons.push(`L1 AI 味得分 ${l1.noai.totalScore}/100 超出放行上限 ${profile.thresholds.maxNoAiScoreForPass}`);
    }
  }

  if (status === "PASS") {
    reasons.push(
      `加权总分 ${overallScore} ≥ ${profile.thresholds.passOverall}，三大主维均 ≥ ${profile.thresholds.minDimensionForPass}，且无严重阻断项`,
    );
  }

  return {
    status,
    exitCode: status === "PASS" ? 0 : status === "REVISE" ? 2 : 3,
    overallScore,
    dimensions: {
      retention: retentionScore,
      logic: logicScore,
      prose: proseScore,
      craftL1: craftL1Score,
    },
    severeIssueCount,
    mediumIssueCount,
    mildIssueCount,
    reasons,
  };
}
