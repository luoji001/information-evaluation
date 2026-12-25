import { runL1Analysis } from "../analyzers/index.js";
import type { RuntimeLlmConfig } from "../config/loader.js";
import { buildBlindComparePrompt } from "../judges/prompts.js";
import { BLIND_COMPARE_JSON_SCHEMA, BlindCompareRoundSchema } from "../judges/schemas.js";
import type { LlmClient } from "../llm/types.js";
import { createRunId } from "../pipeline/evaluate-chapter.js";
import type {
  BlindCompareResult,
  BlindRoundResult,
  LoadedChapter,
  NoAiLexicon,
  RubricProfile,
} from "../types.js";

function mapSlotToVersion(
  slot: "A" | "B" | "TIE",
  order: "V1_FIRST" | "V2_FIRST",
): "V1" | "V2" | "TIE" {
  if (slot === "TIE") return "TIE";
  if (order === "V1_FIRST") return slot === "A" ? "V1" : "V2";
  return slot === "A" ? "V2" : "V1";
}

export function resolveBlindFinalWinner(
  r1: "V1" | "V2" | "TIE",
  r2: "V1" | "V2" | "TIE",
): { finalWinner: BlindCompareResult["finalWinner"]; consistent: boolean; summary: string } {
  if (r1 === r2) {
    if (r1 === "V2") {
      return {
        finalWinner: "V2",
        consistent: true,
        summary: "正反双序盲评结果完全一致：V2（新版）在两轮匿名评测中均胜出，改稿正向有效。",
      };
    }
    if (r1 === "V1") {
      return {
        finalWinner: "V1",
        consistent: true,
        summary: "正反双序盲评结果完全一致：V1（旧版）在两轮匿名评测中均胜出，疑似改稿导致张力或锐气下降。",
      };
    }
    return {
      finalWinner: "TIE",
      consistent: true,
      summary: "正反双序盲评均为平局：两版在追读吸引力与综合质感上旗鼓相当。",
    };
  }
  if (r1 === "TIE" || r2 === "TIE") {
    const winner = r1 === "TIE" ? r2 : r1;
    return {
      finalWinner: winner,
      consistent: false,
      summary: `双序盲评一轮平局、一轮判 ${winner} 胜出：${winner} 存在微弱优势，但差距不大。`,
    };
  }
  return {
    finalWinner: "INCONSISTENT",
    consistent: false,
    summary: "正反两轮结果相反（存在明显位置偏置），说明两版整体差距极小或各有利弊，建议人工定夺。",
  };
}

export async function runBlindCompare(options: {
  readonly v1: LoadedChapter;
  readonly v2: LoadedChapter;
  readonly v1Label: string;
  readonly v2Label: string;
  readonly profile: RubricProfile;
  readonly lexicon: NoAiLexicon;
  readonly client: LlmClient;
  readonly llmConfig: RuntimeLlmConfig;
  readonly onProgress?: (stage: string) => void;
  readonly signal?: AbortSignal;
}): Promise<BlindCompareResult> {
  const { v1, v2, v1Label, v2Label, profile, lexicon, client, llmConfig, onProgress, signal } = options;
  const runId = createRunId("compare");
  const createdAt = new Date().toISOString();

  onProgress?.("L1: 分别计算 V1 与 V2 客观机审指标");
  const v1L1 = runL1Analysis({ chapter: v1, profile, lexicon });
  const v2L1 = runL1Analysis({ chapter: v2, profile, lexicon });

  const runRound = async (order: "V1_FIRST" | "V2_FIRST"): Promise<BlindRoundResult> => {
    const label = order === "V1_FIRST" ? "Round 1/2 (A=V1, B=V2)" : "Round 2/2 (A=V2, B=V1)";
    onProgress?.(`L3 双盲对比: ${label} (${llmConfig.passModels.compare})`);

    const prompt = buildBlindComparePrompt({
      profile,
      slotAContent: order === "V1_FIRST" ? v1.content : v2.content,
      slotBContent: order === "V1_FIRST" ? v2.content : v1.content,
      chapterTitle: v2.meta.chapterTitle || v1.meta.chapterTitle,
    });

    const out = await client.generateStructured({
      model: llmConfig.passModels.compare,
      systemPrompt: prompt.systemPrompt,
      userPrompt: prompt.userPrompt,
      jsonSchema: BLIND_COMPARE_JSON_SCHEMA,
      zodSchema: BlindCompareRoundSchema,
      temperature: 0.15,
      signal,
    });

    return {
      order,
      winnerSlot: out.data.winner,
      winnerVersion: mapSlotToVersion(out.data.winner, order),
      retentionWinner: mapSlotToVersion(out.data.retentionWinner, order),
      logicWinner: mapSlotToVersion(out.data.logicWinner, order),
      proseWinner: mapSlotToVersion(out.data.proseWinner, order),
      reasoning: out.data.reasoning,
      v1Strengths: order === "V1_FIRST" ? out.data.aStrengths : out.data.bStrengths,
      v2Strengths: order === "V1_FIRST" ? out.data.bStrengths : out.data.aStrengths,
      usage: out.usage,
    };
  };

  const r1 = await runRound("V1_FIRST");
  const r2 = await runRound("V2_FIRST");
  const resolved = resolveBlindFinalWinner(r1.winnerVersion, r2.winnerVersion);

  const totalUsage = {
    promptTokens: r1.usage.promptTokens + r2.usage.promptTokens,
    completionTokens: r1.usage.completionTokens + r2.usage.completionTokens,
    totalTokens: r1.usage.totalTokens + r2.usage.totalTokens,
    durationMs: r1.usage.durationMs + r2.usage.durationMs,
  };

  return {
    runId,
    createdAt,
    profileId: profile.id,
    v1Label,
    v2Label,
    v1L1,
    v2L1,
    rounds: [r1, r2],
    finalWinner: resolved.finalWinner,
    consistentAcrossOrders: resolved.consistent,
    summary: resolved.summary,
    totalUsage,
  };
}
