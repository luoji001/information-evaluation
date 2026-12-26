import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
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

export function syncChapterEvaluationToInkos(options: {
  readonly inkosDir: string;
  readonly bookId: string;
  readonly result: ChapterEvaluationResult;
}): InkosChapterSyncPaths {
  const { inkosDir, bookId, result } = options;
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

  return {
    baseDir,
    jsonPath,
    mdPath,
    reviseBriefPath,
    latestPointerPath,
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
    });
  }

  const arcSync = result.arcAudit
    ? syncArcEvaluationToInkos({
        inkosDir,
        bookId,
        result: result.arcAudit,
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
}): InkosArcSyncPaths {
  const { inkosDir, bookId, result } = options;
  const baseDir = resolveInkosEvaluationDir(inkosDir, bookId);
  mkdirSync(baseDir, { recursive: true });

  const jsonPath = join(baseDir, "arc-latest.json");
  const mdPath = join(baseDir, "arc-latest.md");
  const steeringBriefPath = join(baseDir, "arc-steering-latest.md");
  const cooldownMotifsPath = join(baseDir, "cooldown-motifs.json");

  writeFileSync(jsonPath, JSON.stringify(result, null, 2) + "\n", "utf-8");
  writeFileSync(mdPath, renderArcMarkdown(result), "utf-8");
  writeFileSync(steeringBriefPath, result.steeringBrief, "utf-8");

  const mergedCooldowns = Array.from(
    new Set([...(result.audit?.cooldownMotifs ?? []), ...result.fatigue.cooldownMotifs]),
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
