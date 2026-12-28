import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { LoadedInkosArcContext } from "../adapters/inkos.js";
import { countZhChars, mean, round2 } from "../analyzers/text-utils.js";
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
import { computeContentSha256, createRunId, evaluateChapter } from "./evaluate-chapter.js";

export function aggregateBookResults(options: {
  readonly runId: string;
  readonly createdAt: string;
  readonly mode: "full" | "l1-only";
  readonly profileId: string;
  readonly bookId: string;
  readonly bookTitle: string;
  readonly chapters: readonly ChapterEvaluationResult[];
  readonly arcAudit?: ArcEvaluationResult;
}): BookEvaluationResult {
  const { runId, createdAt, mode, profileId, bookId, bookTitle, chapters, arcAudit } = options;
  const sorted = [...chapters].sort(
    (a, b) => (a.chapter.chapterNumber ?? 0) - (b.chapter.chapterNumber ?? 0),
  );

  const passCount = sorted.filter((r) => r.verdict.status === "PASS").length;
  const reviseCount = sorted.filter((r) => r.verdict.status === "REVISE").length;
  const rejectCount = sorted.filter((r) => r.verdict.status === "REJECT").length;

  const overallScores = sorted.map((r) => r.verdict.overallScore);
  const craftL1Scores = sorted.map((r) => r.l1.score);
  const noaiScores = sorted.map((r) => r.l1.noai.totalScore);
  const wordCounts = sorted.map((r) => r.l1.readability.zhCharCount);

  const retentionScores = sorted
    .map((r) => r.verdict.dimensions.retention)
    .filter((v): v is number => v !== undefined);
  const logicScores = sorted
    .map((r) => r.verdict.dimensions.logic)
    .filter((v): v is number => v !== undefined);
  const proseScores = sorted
    .map((r) => r.verdict.dimensions.prose)
    .filter((v): v is number => v !== undefined);

  const issueMap = new Map<string, Set<number>>();
  for (const r of sorted) {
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

  return {
    runId,
    createdAt,
    mode,
    profileId,
    bookId,
    bookTitle,
    chapterCount: sorted.length,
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
    chapters: sorted,
    topRecurringIssues,
    arcAudit,
  };
}

function tryLoadCachedChapterEvaluation(options: {
  readonly cacheDir: string;
  readonly chapter: LoadedChapter;
  readonly profile: RubricProfile;
  readonly mode: "full" | "l1-only";
}): ChapterEvaluationResult | undefined {
  const { cacheDir, chapter, profile, mode } = options;
  const chNum = chapter.meta.chapterNumber;
  if (chNum === undefined) return undefined;
  const cachePath = join(cacheDir, `${String(chNum).padStart(4, "0")}.json`);
  if (!existsSync(cachePath)) return undefined;

  try {
    const cached = JSON.parse(readFileSync(cachePath, "utf-8")) as ChapterEvaluationResult;
    if (!cached || !cached.verdict || !cached.l1) return undefined;
    if (cached.profileId !== profile.id) return undefined;
    // Allow reusing a full eval for l1-only or full, but never l1-only for full
    if (mode === "full" && cached.mode !== "full") return undefined;

    const currentSha = computeContentSha256(chapter.content);
    if (cached.contentSha256) {
      if (cached.contentSha256 !== currentSha) return undefined;
    } else {
      // Legacy fallback: require cache file newer than source AND identical zhCharCount
      if (!existsSync(chapter.meta.sourcePath)) return undefined;
      const cacheMtime = statSync(cachePath).mtimeMs;
      const srcMtime = statSync(chapter.meta.sourcePath).mtimeMs;
      if (cacheMtime < srcMtime) return undefined;
      if (cached.l1.readability.zhCharCount !== countZhChars(chapter.content)) return undefined;
    }

    return {
      ...cached,
      contentSha256: currentSha,
      fromCache: true,
    };
  } catch {
    return undefined;
  }
}

export async function evaluateBook(options: {
  readonly bookId: string;
  readonly bookTitle: string;
  readonly chapters: readonly LoadedChapter[];
  readonly profile: RubricProfile;
  readonly lexicon: NoAiLexicon;
  readonly fatigueLexicon?: FatigueLexicon;
  readonly arcContext?: LoadedInkosArcContext;
  readonly includeArcAudit?: boolean;
  readonly incremental?: boolean;
  readonly cacheDir?: string;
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
  let cacheHits = 0;

  for (let i = 0; i < chapters.length; i += 1) {
    const ch = chapters[i]!;
    const tag = `[${i + 1}/${chapters.length}] 第${ch.meta.chapterNumber ?? i + 1}章《${ch.meta.chapterTitle}》`;

    if (options.incremental && options.cacheDir) {
      const cached = tryLoadCachedChapterEvaluation({
        cacheDir: options.cacheDir,
        chapter: ch,
        profile,
        mode,
      });
      if (cached) {
        cacheHits += 1;
        onProgress?.(`复用缓存 ${tag} (内容未变，0 Token，${cached.verdict.status} ${cached.verdict.overallScore})`);
        results.push(cached);
        continue;
      }
    }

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

  if (options.incremental && cacheHits > 0) {
    onProgress?.(`增量评测缓存命中 ${cacheHits}/${chapters.length} 章`);
  }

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

  return aggregateBookResults({
    runId,
    createdAt,
    mode,
    profileId: profile.id,
    bookId,
    bookTitle,
    chapters: results,
    arcAudit,
  });
}
