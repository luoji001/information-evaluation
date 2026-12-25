import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import type { LoadedChapter, PreviousChapterSnippet } from "../types.js";
import { stripChapterMarkdownHeader } from "./inkos.js";

function inferChapterNumber(fileName: string): number | undefined {
  const m = fileName.match(/^(\d+)/) ?? fileName.match(/第\s*(\d+)\s*章/);
  if (!m) return undefined;
  const n = Number.parseInt(m[1]!, 10);
  return Number.isFinite(n) ? n : undefined;
}

export function loadStandaloneFile(options: {
  readonly filePath: string;
  readonly genre?: string;
  readonly bookTitle?: string;
  readonly chapterNumber?: number;
  readonly previousFiles?: readonly string[];
}): LoadedChapter {
  const absPath = resolve(options.filePath);
  if (!existsSync(absPath)) {
    throw new Error(`Chapter file not found: ${absPath}`);
  }
  const raw = readFileSync(absPath, "utf-8");
  const { title, body } = stripChapterMarkdownHeader(raw);
  const fileBase = basename(absPath, extname(absPath));
  const chapterNumber = options.chapterNumber ?? inferChapterNumber(fileBase);

  const previousChapters: PreviousChapterSnippet[] = (options.previousFiles ?? [])
    .filter((p) => existsSync(resolve(p)))
    .map((p, idx) => {
      const prevAbs = resolve(p);
      const stripped = stripChapterMarkdownHeader(readFileSync(prevAbs, "utf-8"));
      const base = basename(prevAbs, extname(prevAbs));
      return {
        chapterNumber: inferChapterNumber(base) ?? idx + 1,
        title: stripped.title || base,
        content: stripped.body,
      };
    });

  return {
    meta: {
      bookTitle: options.bookTitle,
      genre: options.genre,
      chapterNumber,
      chapterTitle: title || fileBase,
      sourcePath: absPath,
    },
    content: body,
    storyContext:
      previousChapters.length > 0
        ? {
            previousSummaries: [],
            previousChapters,
          }
        : undefined,
    adapter: "standalone",
  };
}

export function listStandaloneDirectoryChapters(dirPath: string): { number: number; filePath: string }[] {
  const absDir = resolve(dirPath);
  if (!existsSync(absDir)) {
    throw new Error(`Directory not found: ${absDir}`);
  }
  const files = readdirSync(absDir)
    .filter((f) => (f.endsWith(".md") || f.endsWith(".txt")) && !f.startsWith("."))
    .sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true }));

  return files.map((file, idx) => ({
    number: inferChapterNumber(file) ?? idx + 1,
    filePath: join(absDir, file),
  }));
}
