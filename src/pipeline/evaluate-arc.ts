import type { LoadedInkosArcContext } from "../adapters/inkos.js";
import { analyzeArcFatigueForWindow } from "../analyzers/arc-fatigue.js";
import { loadFatigueLexicon, type RuntimeLlmConfig } from "../config/loader.js";
import { buildArcAuditPrompt } from "../judges/prompts.js";
import { ARC_AUDIT_JSON_SCHEMA, ArcAuditPassSchema } from "../judges/schemas.js";
import type { LlmClient } from "../llm/types.js";
import type {
  ArcAuditPassResult,
  ArcEvaluationResult,
  ArcFatigueMetrics,
  FatigueLexicon,
  LlmUsage,
  RubricProfile,
  StructuredChapterSummary,
  WritingMode,
} from "../types.js";
import { createRunId } from "./evaluate-chapter.js";

function dedupeStrings(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = clean.slice(0, 12);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

export function buildArcSteeringBrief(options: {
  readonly bookTitle: string;
  readonly fromChapter: number;
  readonly toChapter: number;
  readonly writingMode?: WritingMode;
  readonly profile: RubricProfile;
  readonly fatigue: ArcFatigueMetrics;
  readonly audit?: ArcAuditPassResult;
}): string {
  const { bookTitle, fromChapter, toChapter, writingMode, profile, fatigue, audit } = options;

  const strengths = dedupeStrings([
    ...(audit?.mustKeepStrengths ?? []),
    ...(audit?.mustKeepStrengths?.length ? [] : (profile.preserveStrengths ?? [])),
  ]).slice(0, 4);

  const clusterCooldowns =
    fatigue.overusedMotifs.length > 0
      ? fatigue.overusedMotifs
          .filter((m) => m.source === "cluster")
          .map((m) => `${m.label}（${m.matchedSamples.slice(0, 3).join("/")}）`)
      : [...fatigue.cooldownMotifs];
  // When LLM arc audit produced curated cooldown motifs, combine only with deterministic cluster motifs
  // so unvetted dynamic raw n-grams never pollute the writer's ban list.
  const cooldowns = dedupeStrings(
    audit?.cooldownMotifs?.length
      ? [...audit.cooldownMotifs, ...clusterCooldowns]
      : [...fatigue.cooldownMotifs],
  ).slice(0, 8);

  const lines: string[] = [
    `# 写前弧光纠偏单 — 《${bookTitle}》（基于第 ${fromChapter}–${toChapter} 章体检，适用于第 ${toChapter + 1}–${toChapter + 3} 章规划）`,
    "",
  ];

  lines.push("## 1. 必须保持的亮点（严禁磨平）");
  if (strengths.length === 0) {
    lines.push("- 保持当前强钩子、清晰筹码与干脆节奏。");
  } else {
    for (const s of strengths) lines.push(`- ${s}`);
  }
  lines.push("");

  lines.push("## 2. 未来 3–5 章冷却禁用清单（意象 / 道具 / 反应模板）");
  if (cooldowns.length === 0) {
    lines.push("- 暂无高频透支意象。");
  } else {
    const compactCooldowns = cooldowns.map((c) => c.replace(/（[^）]{16,}）/g, "")).slice(0, 8);
    lines.push(`- 近 ${fatigue.windowSize} 章已透支，下 3 章避用：${compactCooldowns.join("、")}`);
  }
  lines.push("");

  lines.push("## 3. 核心角色与主线伏笔召回提醒");
  const recallLines: string[] = [];
  if (fatigue.starvedPrimaryRoles.length > 0) {
    const roleSummary = fatigue.starvedPrimaryRoles
      .slice(0, 4)
      .map((r) => `「${r.name}」离线${r.chaptersSinceLastSeen}章(上次第${r.lastSeenChapter ?? 0}章)`)
      .join("；");
    recallLines.push(`- 主要角色离线告警：${roleSummary}，建议择机切回视角或推动其支线。`);
  }
  if (fatigue.stalledHooks.length > 0) {
    const hookSummary = fatigue.stalledHooks
      .slice(0, 4)
      .map((h) => `\`${h.hookId}\`(${h.type}, 停滞${h.chaptersStalled}章)`)
      .join("；");
    recallLines.push(`- 活跃伏笔停滞：${hookSummary}，建议安排实质推进。`);
  }
  if (fatigue.consecutiveHighTensionChapters >= 4) {
    recallLines.push(`- 已连续 ${fatigue.consecutiveHighTensionChapters} 章全程高紧绷无缓冲，建议留出 10%–15% 活人呼吸感与烟火气细节。`);
  }
  if (recallLines.length === 0) {
    lines.push("- 当前主要角色与活跃主线伏笔节奏均衡。");
  } else {
    lines.push(...recallLines);
  }
  lines.push("");

  lines.push("## 4. 下 1–3 章强制变奏与规划指令");
  const directives = audit?.nextChapterDirectives?.slice(0, 5) ?? [];
  if (directives.length > 0) {
    for (let i = 0; i < directives.length; i += 1) {
      lines.push(`${i + 1}. ${directives[i]}`);
    }
  } else {
    const fallback =
      writingMode === "discovery"
        ? [
            "优先从作者最新的每日灵感碎片中选取 1–2 个鲜活切面，自然钩回现有活跃伏笔或老角色，避免写成脱离主干人物的孤立段子。",
            "保持人物当下真实处境与财务/规则边界，不强行把故事掰向预设结局，让新矛盾与代价自然生长。",
          ]
        : (profile.arcAuditCriteria?.fallbackDirectives ?? [
            "避免复用近 3 章相同的场景闭环与单一事件模板，切换新切面、新视角或新博弈维度。",
            "为各方角色赋予站得住脚的利益与处境逻辑，避免脸谱化工具人；让主角面对真实代价或两难选择以拉高张力。",
          ]);
    for (let i = 0; i < fallback.length; i += 1) {
      lines.push(`${i + 1}. ${fallback[i]}`);
    }
  }

  let output = lines.join("\n").trim() + "\n";
  // Keep steering brief compact while preserving all Section 4 directives intact
  if (output.length > 2600) {
    output = output.slice(0, 2580).trimEnd() + "\n...[已精简]\n";
  }
  return output;
}

export async function evaluateArc(options: {
  readonly context: LoadedInkosArcContext;
  readonly profile: RubricProfile;
  readonly fatigueLexicon?: FatigueLexicon;
  readonly mode: "full" | "l1-only";
  readonly client?: LlmClient;
  readonly llmConfig?: RuntimeLlmConfig;
  readonly onProgress?: (stage: string) => void;
  readonly signal?: AbortSignal;
}): Promise<ArcEvaluationResult> {
  const { context, profile, mode, onProgress } = options;
  const fatigueLexicon = options.fatigueLexicon ?? loadFatigueLexicon();
  const runId = createRunId("arc");
  const createdAt = new Date().toISOString();

  onProgress?.(`L1: 跨章疲劳与角色/伏笔失衡统计（第 ${context.fromChapter}–${context.toChapter} 章）`);
  const { metrics: fatigue } = analyzeArcFatigueForWindow({
    windowChapters: context.windowChapters,
    currentChapterNumber: context.toChapter,
    allSummaries: context.allSummariesUpToTarget,
    structuredHooks: context.structuredHooks,
    roleRoster: context.roleRoster,
    properNounSources: [context.bookTitle, context.bookId, context.bookRules, context.styleGuide],
    profile,
    fatigueLexicon,
    includeCurrentInIssues: false,
    respectFullWindow: true,
  });

  // Build window summaries; synthesize minimal fallback from chapter titles if summaries missing
  const summaryByChap = new Map<number, StructuredChapterSummary>();
  for (const s of context.allSummariesUpToTarget) {
    summaryByChap.set(s.chapter, s);
  }
  const windowSummaries: StructuredChapterSummary[] = context.windowChapters.map(
    (ch) =>
      summaryByChap.get(ch.chapterNumber) ?? {
        chapter: ch.chapterNumber,
        title: ch.title,
        events: ch.content.slice(0, 260),
      },
  );

  let audit: ArcAuditPassResult | undefined;
  let usage: LlmUsage | undefined;

  if (mode === "full") {
    if (!options.client || !options.llmConfig) {
      throw new Error("LLM client and config are required for full arc evaluation mode");
    }
    onProgress?.(`Arc Audit Pass: 首席主编区间弧光体检 (${options.llmConfig.passModels.arc})`);
    const { systemPrompt, userPrompt } = buildArcAuditPrompt({
      bookTitle: context.bookTitle,
      genre: context.genre,
      writingMode: context.writingMode,
      profile,
      fromChapter: context.fromChapter,
      toChapter: context.toChapter,
      windowSummaries,
      windowChapters: context.windowChapters,
      fatigue,
      structuredHooks: context.structuredHooks,
      outlineDigest: context.outlineDigest,
      dailyIdeas: context.dailyIdeas,
    });
    const out = await options.client.generateStructured({
      model: options.llmConfig.passModels.arc,
      systemPrompt,
      userPrompt,
      jsonSchema: ARC_AUDIT_JSON_SCHEMA,
      zodSchema: ArcAuditPassSchema,
      temperature: 0.2,
      signal: options.signal,
    });
    audit = out.data;
    usage = out.usage;
  }

  const steeringBrief = buildArcSteeringBrief({
    bookTitle: context.bookTitle,
    fromChapter: context.fromChapter,
    toChapter: context.toChapter,
    writingMode: context.writingMode,
    profile,
    fatigue,
    audit,
  });

  return {
    runId,
    createdAt,
    mode,
    profileId: profile.id,
    bookId: context.bookId,
    bookTitle: context.bookTitle,
    fromChapter: context.fromChapter,
    toChapter: context.toChapter,
    windowSize: context.windowChapters.length,
    fatigue,
    audit,
    usage,
    steeringBrief,
  };
}
