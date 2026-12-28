import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { aggregateBookResults } from "../pipeline/evaluate-book.js";
import type {
  ArcEvaluationResult,
  BlindCompareResult,
  BookEvaluationResult,
  ChapterEvaluationResult,
} from "../types.js";
import {
  renderArcMarkdown,
  renderBookMarkdown,
  renderChapterMarkdown,
  renderChapterReviseBriefMarkdown,
  renderCompareMarkdown,
} from "./markdown.js";

export interface InkosChapterSyncPaths {
  readonly baseDir: string;
  readonly jsonPath: string;
  readonly mdPath: string;
  readonly reviseBriefPath: string;
  readonly latestPointerPath: string;
  readonly bookRollupJsonPath?: string;
  readonly bookRollupMdPath?: string;
}

export interface InkosBookSyncPaths {
  readonly baseDir: string;
  readonly bookJsonPath: string;
  readonly bookMdPath: string;
  readonly chapterCount: number;
  readonly arcSync?: InkosArcSyncPaths;
}

export interface InkosArcSyncPaths {
  readonly baseDir: string;
  readonly jsonPath: string;
  readonly mdPath: string;
  readonly steeringBriefPath: string;
  readonly cooldownMotifsPath: string;
}

export interface InkosCompareSyncPaths {
  readonly baseDir: string;
  readonly jsonPath: string;
  readonly mdPath: string;
}

export function resolveInkosEvaluationDir(inkosDir: string, bookId: string): string {
  return join(resolve(inkosDir), ".inkos", "evaluations", bookId);
}

function padChapterNumber(chapterNumber?: number): string {
  return String(chapterNumber ?? 0).padStart(4, "0");
}

/**
 * Rebuild `book-latest.json` and `book-latest.md` by aggregating all synced chapter evaluations
 * under `<inkosDir>/.inkos/evaluations/<bookId>/chapters/*.json` (+ optional `arc-latest.json`).
 */
export function rollupInkosBookSummaryFromSyncedChapters(options: {
  readonly inkosDir: string;
  readonly bookId: string;
  readonly bookTitleOverride?: string;
}): { bookJsonPath: string; bookMdPath: string; result: BookEvaluationResult } | undefined {
  const { inkosDir, bookId } = options;
  const baseDir = resolveInkosEvaluationDir(inkosDir, bookId);
  const chaptersDir = join(baseDir, "chapters");
  if (!existsSync(chaptersDir)) return undefined;

  const files = readdirSync(chaptersDir)
    .filter((f) => /^\d+\.json$/.test(f))
    .sort();
  if (files.length === 0) return undefined;

  const chapters: ChapterEvaluationResult[] = [];
  for (const file of files) {
    try {
      const parsed = JSON.parse(readFileSync(join(chaptersDir, file), "utf-8")) as ChapterEvaluationResult;
      if (parsed && parsed.chapter && parsed.verdict && parsed.l1) {
        chapters.push(parsed);
      }
    } catch {
      // ignore corrupted json
    }
  }
  if (chapters.length === 0) return undefined;

  let arcAudit: ArcEvaluationResult | undefined;
  const arcPath = join(baseDir, "arc-latest.json");
  if (existsSync(arcPath)) {
    try {
      arcAudit = JSON.parse(readFileSync(arcPath, "utf-8")) as ArcEvaluationResult;
    } catch {
      arcAudit = undefined;
    }
  }

  const latestCh = chapters[chapters.length - 1]!;
  const hasFull = chapters.some((c) => c.mode === "full");
  const bookTitle =
    options.bookTitleOverride ??
    arcAudit?.bookTitle ??
    latestCh.chapter.bookTitle ??
    bookId;

  const aggregated = aggregateBookResults({
    runId: `book-rollup-${new Date().toISOString().replace(/[:.]/g, "-")}`,
    createdAt: new Date().toISOString(),
    mode: hasFull ? "full" : "l1-only",
    profileId: latestCh.profileId,
    bookId,
    bookTitle,
    chapters,
    arcAudit,
  });

  const bookJsonPath = join(baseDir, "book-latest.json");
  const bookMdPath = join(baseDir, "book-latest.md");
  writeFileSync(bookJsonPath, JSON.stringify(aggregated, null, 2) + "\n", "utf-8");
  writeFileSync(bookMdPath, renderBookMarkdown(aggregated), "utf-8");

  return { bookJsonPath, bookMdPath, result: aggregated };
}

export function syncChapterEvaluationToInkos(options: {
  readonly inkosDir: string;
  readonly bookId: string;
  readonly result: ChapterEvaluationResult;
  readonly skipBookRollup?: boolean;
}): InkosChapterSyncPaths {
  const { inkosDir, bookId, result, skipBookRollup } = options;
  const baseDir = resolveInkosEvaluationDir(inkosDir, bookId);
  const chaptersDir = join(baseDir, "chapters");
  mkdirSync(chaptersDir, { recursive: true });

  const slug = padChapterNumber(result.chapter.chapterNumber);
  const jsonPath = join(chaptersDir, `${slug}.json`);
  const mdPath = join(chaptersDir, `${slug}.md`);
  const reviseBriefPath = join(chaptersDir, `${slug}.revise-brief.md`);
  const latestPointerPath = join(baseDir, "latest-chapter.json");

  writeFileSync(jsonPath, JSON.stringify(result, null, 2) + "\n", "utf-8");
  writeFileSync(mdPath, renderChapterMarkdown(result), "utf-8");
  writeFileSync(reviseBriefPath, renderChapterReviseBriefMarkdown(result), "utf-8");

  const pointer = {
    bookId,
    chapterNumber: result.chapter.chapterNumber ?? null,
    chapterTitle: result.chapter.chapterTitle,
    runId: result.runId,
    mode: result.mode,
    status: result.verdict.status,
    overallScore: result.verdict.overallScore,
    updatedAt: result.createdAt,
    files: {
      json: `chapters/${slug}.json`,
      report: `chapters/${slug}.md`,
      reviseBrief: `chapters/${slug}.revise-brief.md`,
    },
  };
  writeFileSync(latestPointerPath, JSON.stringify(pointer, null, 2) + "\n", "utf-8");

  const rollup = skipBookRollup
    ? undefined
    : rollupInkosBookSummaryFromSyncedChapters({
        inkosDir,
        bookId,
        bookTitleOverride: result.chapter.bookTitle,
      });

  return {
    baseDir,
    jsonPath,
    mdPath,
    reviseBriefPath,
    latestPointerPath,
    bookRollupJsonPath: rollup?.bookJsonPath,
    bookRollupMdPath: rollup?.bookMdPath,
  };
}

export function syncBookEvaluationToInkos(options: {
  readonly inkosDir: string;
  readonly bookId: string;
  readonly result: BookEvaluationResult;
}): InkosBookSyncPaths {
  const { inkosDir, bookId, result } = options;
  const baseDir = resolveInkosEvaluationDir(inkosDir, bookId);
  mkdirSync(baseDir, { recursive: true });

  const bookJsonPath = join(baseDir, "book-latest.json");
  const bookMdPath = join(baseDir, "book-latest.md");

  writeFileSync(bookJsonPath, JSON.stringify(result, null, 2) + "\n", "utf-8");
  writeFileSync(bookMdPath, renderBookMarkdown(result), "utf-8");

  for (const ch of result.chapters) {
    syncChapterEvaluationToInkos({
      inkosDir,
      bookId,
      result: ch,
      skipBookRollup: true,
    });
  }

  const arcSync = result.arcAudit
    ? syncArcEvaluationToInkos({
        inkosDir,
        bookId,
        result: result.arcAudit,
        skipBookRollup: true,
      })
    : undefined;

  return {
    baseDir,
    bookJsonPath,
    bookMdPath,
    chapterCount: result.chapters.length,
    arcSync,
  };
}

export function syncArcEvaluationToInkos(options: {
  readonly inkosDir: string;
  readonly bookId: string;
  readonly result: ArcEvaluationResult;
  readonly skipBookRollup?: boolean;
}): InkosArcSyncPaths {
  const { inkosDir, bookId, result, skipBookRollup } = options;
  const baseDir = resolveInkosEvaluationDir(inkosDir, bookId);
  mkdirSync(baseDir, { recursive: true });

  const jsonPath = join(baseDir, "arc-latest.json");
  const mdPath = join(baseDir, "arc-latest.md");
  const steeringBriefPath = join(baseDir, "arc-steering-latest.md");
  const cooldownMotifsPath = join(baseDir, "cooldown-motifs.json");

  writeFileSync(jsonPath, JSON.stringify(result, null, 2) + "\n", "utf-8");
  writeFileSync(mdPath, renderArcMarkdown(result), "utf-8");
  writeFileSync(steeringBriefPath, result.steeringBrief, "utf-8");

  const clusterCooldowns =
    result.fatigue.overusedMotifs.length > 0
      ? result.fatigue.overusedMotifs
          .filter((m) => m.source === "cluster")
          .map((m) => `${m.label}（${m.matchedSamples.slice(0, 3).join("/")}）`)
      : [...result.fatigue.cooldownMotifs];
  const mergedCooldowns = Array.from(
    new Set(
      result.audit?.cooldownMotifs?.length
        ? [...result.audit.cooldownMotifs, ...clusterCooldowns]
        : [...result.fatigue.cooldownMotifs],
    ),
  );
  const cooldownPayload = {
    bookId,
    runId: result.runId,
    updatedAt: result.createdAt,
    fromChapter: result.fromChapter,
    toChapter: result.toChapter,
    appliesToChapters: [result.toChapter + 1, result.toChapter + 3],
    cooldownMotifs: mergedCooldowns,
    overusedMotifs: result.fatigue.overusedMotifs,
    starvedPrimaryRoles: result.fatigue.starvedPrimaryRoles,
    stalledHooks: result.fatigue.stalledHooks,
    consecutiveHighTensionChapters: result.fatigue.consecutiveHighTensionChapters,
  };
  writeFileSync(cooldownMotifsPath, JSON.stringify(cooldownPayload, null, 2) + "\n", "utf-8");

  if (!skipBookRollup) {
    rollupInkosBookSummaryFromSyncedChapters({
      inkosDir,
      bookId,
      bookTitleOverride: result.bookTitle,
    });
  }

  return {
    baseDir,
    jsonPath,
    mdPath,
    steeringBriefPath,
    cooldownMotifsPath,
  };
}

export function syncCompareEvaluationToInkos(options: {
  readonly inkosDir: string;
  readonly bookId: string;
  readonly chapterNumber: number;
  readonly result: BlindCompareResult;
}): InkosCompareSyncPaths {
  const { inkosDir, bookId, chapterNumber, result } = options;
  const baseDir = resolveInkosEvaluationDir(inkosDir, bookId);
  const comparisonsDir = join(baseDir, "comparisons");
  mkdirSync(comparisonsDir, { recursive: true });

  const slug = padChapterNumber(chapterNumber);
  const jsonPath = join(comparisonsDir, `${slug}-latest.json`);
  const mdPath = join(comparisonsDir, `${slug}-latest.md`);

  writeFileSync(jsonPath, JSON.stringify(result, null, 2) + "\n", "utf-8");
  writeFileSync(mdPath, renderCompareMarkdown(result), "utf-8");

  return {
    baseDir,
    jsonPath,
    mdPath,
  };
}
