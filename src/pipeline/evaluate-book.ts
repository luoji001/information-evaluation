import type { LoadedInkosArcContext } from "../adapters/inkos.js";
import { mean, round2 } from "../analyzers/text-utils.js";
import { loadFatigueLexicon, type RuntimeLlmConfig } from "../config/loader.js";
import type { LlmClient } from "../llm/types.js";
import type {
  ArcEvaluationResult,
  BookEvaluationResult,
  ChapterEvaluationResult,
  FatigueLexicon,
  LoadedChapter,
  NoAiLexicon,
  RubricProfile,
} from "../types.js";
import { evaluateArc } from "./evaluate-arc.js";
import { createRunId, evaluateChapter } from "./evaluate-chapter.js";

export async function evaluateBook(options: {
  readonly bookId: string;
  readonly bookTitle: string;
  readonly chapters: readonly LoadedChapter[];
  readonly profile: RubricProfile;
  readonly lexicon: NoAiLexicon;
  readonly fatigueLexicon?: FatigueLexicon;
  readonly arcContext?: LoadedInkosArcContext;
  readonly includeArcAudit?: boolean;
  readonly mode: "full" | "l1-only";
  readonly client?: LlmClient;
  readonly llmConfig?: RuntimeLlmConfig;
  readonly concurrency?: number;
  readonly onProgress?: (stage: string) => void;
  readonly signal?: AbortSignal;
}): Promise<BookEvaluationResult> {
  const { bookId, bookTitle, chapters, profile, lexicon, mode, onProgress } = options;
  const fatigueLexicon = options.fatigueLexicon ?? loadFatigueLexicon();
  const runId = createRunId("book");
  const createdAt = new Date().toISOString();

  const results: ChapterEvaluationResult[] = [];
  for (let i = 0; i < chapters.length; i += 1) {
    const ch = chapters[i]!;
    const tag = `[${i + 1}/${chapters.length}] 第${ch.meta.chapterNumber ?? i + 1}章《${ch.meta.chapterTitle}》`;
    onProgress?.(`开始评测 ${tag}`);
    const res = await evaluateChapter({
      chapter: ch,
      profile,
      lexicon,
      fatigueLexicon,
      mode,
      client: options.client,
      llmConfig: options.llmConfig,
      concurrency: options.concurrency,
      onProgress: (sub) => onProgress?.(`${tag} -> ${sub}`),
      signal: options.signal,
    });
    results.push(res);
  }

  const passCount = results.filter((r) => r.verdict.status === "PASS").length;
  const reviseCount = results.filter((r) => r.verdict.status === "REVISE").length;
  const rejectCount = results.filter((r) => r.verdict.status === "REJECT").length;

  const overallScores = results.map((r) => r.verdict.overallScore);
  const craftL1Scores = results.map((r) => r.l1.score);
  const noaiScores = results.map((r) => r.l1.noai.totalScore);
  const wordCounts = results.map((r) => r.l1.readability.zhCharCount);

  const retentionScores = results
    .map((r) => r.verdict.dimensions.retention)
    .filter((v): v is number => v !== undefined);
  const logicScores = results
    .map((r) => r.verdict.dimensions.logic)
    .filter((v): v is number => v !== undefined);
  const proseScores = results
    .map((r) => r.verdict.dimensions.prose)
    .filter((v): v is number => v !== undefined);

  // Aggregate recurring issues across chapters
  const issueMap = new Map<string, Set<number>>();
  for (const r of results) {
    const chNum = r.chapter.chapterNumber ?? 0;
    for (const iss of r.l1.issues) {
      const key = `[L1:${iss.code}] ${iss.message.split("（")[0]}`;
      if (!issueMap.has(key)) issueMap.set(key, new Set());
      issueMap.get(key)!.add(chNum);
    }
    if (r.l2) {
      const l2Items = [
        ...r.l2.retention.dropOffRisks.map((i) => `[追读] ${i.title}`),
        ...r.l2.logic.issues.map((i) => `[逻辑] ${i.title}`),
        ...r.l2.prose.issues.map((i) => `[文采] ${i.title}`),
      ];
      for (const label of l2Items) {
        if (!issueMap.has(label)) issueMap.set(label, new Set());
        issueMap.get(label)!.add(chNum);
      }
    }
  }

  const topRecurringIssues = Array.from(issueMap.entries())
    .map(([label, set]) => ({
      label,
      count: set.size,
      chapters: Array.from(set).sort((a, b) => a - b),
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);

  let arcAudit: ArcEvaluationResult | undefined;
  const shouldRunArc = options.includeArcAudit ?? chapters.length >= 3;
  if (shouldRunArc && options.arcContext) {
    onProgress?.("开始执行区间弧光体检（Arc Audit）...");
    arcAudit = await evaluateArc({
      context: options.arcContext,
      profile,
      fatigueLexicon,
      mode,
      client: options.client,
      llmConfig: options.llmConfig,
      onProgress: (sub) => onProgress?.(`[arc] ${sub}`),
      signal: options.signal,
    });
  }

  return {
    runId,
    createdAt,
    mode,
    profileId: profile.id,
    bookId,
    bookTitle,
    chapterCount: results.length,
    passCount,
    reviseCount,
    rejectCount,
    averages: {
      overall: round2(mean(overallScores)),
      craftL1: round2(mean(craftL1Scores)),
      retention: retentionScores.length > 0 ? round2(mean(retentionScores)) : undefined,
      logic: logicScores.length > 0 ? round2(mean(logicScores)) : undefined,
      prose: proseScores.length > 0 ? round2(mean(proseScores)) : undefined,
      noaiScore: round2(mean(noaiScores)),
      zhCharCount: Math.round(mean(wordCounts)),
    },
    chapters: results,
    topRecurringIssues,
    arcAudit,
  };
}
