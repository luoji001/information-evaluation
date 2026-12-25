import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { BookStoryContext, ChapterMeta, LoadedChapter, PreviousChapterSnippet } from "../types.js";

interface InkosBookJson {
  readonly id?: string;
  readonly title?: string;
  readonly platform?: string;
  readonly genre?: string;
  readonly chapterWordCount?: number;
  readonly minChapterLength?: number;
  readonly maxChapterLength?: number;
}

interface InkosChapterSummaryEntry {
  readonly chapter?: number;
  readonly chapterNumber?: number;
  readonly title?: string;
  readonly events?: string;
  readonly stateChanges?: string;
  readonly hookActivity?: string;
  readonly mood?: string;
}

export interface InkosChapterRef {
  readonly number: number;
  readonly title: string;
  readonly filePath: string;
}

export interface InkosRevisionRef {
  readonly id: string;
  readonly filePath: string;
  readonly mtimeMs: number;
}

function readTextIfExists(filePath: string, maxChars?: number): string | undefined {
  if (!existsSync(filePath)) return undefined;
  const raw = readFileSync(filePath, "utf-8").trim();
  if (!raw) return undefined;
  if (maxChars && raw.length > maxChars) {
    return `${raw.slice(0, maxChars)}\n...[已截断，原文共 ${raw.length} 字]`;
  }
  return raw;
}

export function stripChapterMarkdownHeader(raw: string): { title?: string; body: string } {
  let text = raw.replace(/^\uFEFF/, "").trim();
  // Strip YAML frontmatter if present
  if (text.startsWith("---\n") || text.startsWith("---\r\n")) {
    const endIdx = text.indexOf("\n---", 3);
    if (endIdx > 0) {
      text = text.slice(endIdx + 4).trim();
    }
  }
  const lines = text.split(/\r?\n/);
  const firstLine = lines[0]?.trim() ?? "";
  let title: string | undefined;
  if (firstLine.startsWith("#")) {
    title = firstLine.replace(/^#+\s*/, "").trim();
    text = lines.slice(1).join("\n").trim();
  }
  return { title, body: text };
}

export function resolveInkosWorkSourceDir(inkosDir: string, bookId: string): string {
  const base = resolve(inkosDir);
  const candidates = [
    join(base, "works", bookId, "source"),
    join(base, bookId, "source"),
    join(base, bookId),
    base,
  ];
  for (const candidate of candidates) {
    if (existsSync(join(candidate, "chapters")) && existsSync(join(candidate, "book.json"))) {
      return candidate;
    }
  }
  throw new Error(
    `Cannot locate InkOS book source for "${bookId}" under "${base}". Expected <inkosDir>/works/${bookId}/source/{book.json,chapters/}.`,
  );
}

export function listInkosBooks(inkosDir: string): string[] {
  const worksDir = join(resolve(inkosDir), "works");
  if (!existsSync(worksDir)) return [];
  return readdirSync(worksDir)
    .filter((name) => {
      const sourceDir = join(worksDir, name, "source");
      return existsSync(join(sourceDir, "book.json")) && existsSync(join(sourceDir, "chapters"));
    })
    .sort();
}

export function listInkosChapters(sourceDir: string): InkosChapterRef[] {
  const chaptersDir = join(sourceDir, "chapters");
  if (!existsSync(chaptersDir)) return [];
  const entries = readdirSync(chaptersDir)
    .filter((name) => name.endsWith(".md") && !name.startsWith("."))
    .map((name) => {
      const match = name.match(/^(\d+)[_-]?(.*)\.md$/);
      if (!match) return undefined;
      const number = Number.parseInt(match[1]!, 10);
      const title = (match[2] || `第${number}章`).trim();
      return {
        number,
        title,
        filePath: join(chaptersDir, name),
      };
    })
    .filter((item): item is InkosChapterRef => Boolean(item))
    .sort((a, b) => a.number - b.number);
  return entries;
}

export function listInkosChapterRevisions(sourceDir: string, chapterNumber: number): InkosRevisionRef[] {
  const padded = String(chapterNumber).padStart(4, "0");
  const verDir = join(sourceDir, "chapters", ".versions", padded);
  if (!existsSync(verDir)) return [];
  return readdirSync(verDir)
    .filter((name) => name.endsWith(".md"))
    .map((name) => {
      const filePath = join(verDir, name);
      return {
        id: name.replace(/\.md$/, ""),
        filePath,
        mtimeMs: statSync(filePath).mtimeMs,
      };
    })
    .sort((a, b) => a.mtimeMs - b.mtimeMs);
}

function loadPreviousSummaries(sourceDir: string, chapterNumber: number, windowSize = 5): string[] {
  const jsonPath = join(sourceDir, "story", "state", "chapter_summaries.json");
  if (existsSync(jsonPath)) {
    try {
      const parsed = JSON.parse(readFileSync(jsonPath, "utf-8")) as
        | { chapters?: InkosChapterSummaryEntry[]; summaries?: InkosChapterSummaryEntry[] }
        | InkosChapterSummaryEntry[];
      const list = Array.isArray(parsed)
        ? parsed
        : (parsed.chapters ?? parsed.summaries ?? []);
      const prior = list
        .filter((item) => {
          const num = item.chapter ?? item.chapterNumber ?? 0;
          return num > 0 && num < chapterNumber;
        })
        .sort((a, b) => (a.chapter ?? a.chapterNumber ?? 0) - (b.chapter ?? b.chapterNumber ?? 0))
        .slice(-windowSize);

      return prior.map((item) => {
        const num = item.chapter ?? item.chapterNumber ?? 0;
        const parts = [`第${num}章《${item.title ?? ""}》`];
        if (item.events) parts.push(`事件：${item.events}`);
        if (item.stateChanges) parts.push(`状态变化：${item.stateChanges}`);
        if (item.hookActivity) parts.push(`伏笔推进：${item.hookActivity}`);
        return parts.join("\n");
      });
    } catch {
      // fall through to markdown fallback
    }
  }

  const md = readTextIfExists(join(sourceDir, "story", "chapter_summaries.md"), 6000);
  return md ? [md] : [];
}

function loadRoleCards(sourceDir: string, maxTotalChars = 5000): string | undefined {
  const rolesRoot = join(sourceDir, "story", "roles");
  if (!existsSync(rolesRoot)) return undefined;

  const chunks: string[] = [];
  let total = 0;

  const walk = (dir: string) => {
    const entries = readdirSync(dir).sort();
    for (const entry of entries) {
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        walk(full);
      } else if (entry.endsWith(".md") && total < maxTotalChars) {
        const text = readTextIfExists(full, 900);
        if (text) {
          const block = `### 角色：${basename(entry, ".md")}\n${text}`;
          chunks.push(block);
          total += block.length;
        }
      }
    }
  };

  walk(rolesRoot);
  return chunks.length > 0 ? chunks.join("\n\n") : undefined;
}

function loadStateSnapshot(sourceDir: string, chapterNumber: number): string | undefined {
  // Prefer pre-chapter snapshot (chapterNumber - 1) to avoid future state leakage when evaluating historical chapters.
  const priorSnapDir = join(sourceDir, "story", "snapshots", String(Math.max(0, chapterNumber - 1)));
  const candidates = [
    join(priorSnapDir, "current_state.md"),
    join(priorSnapDir, "current_state.json"),
    join(sourceDir, "story", "current_state.md"),
    join(sourceDir, "story", "state", "current_state.json"),
  ];
  for (const candidate of candidates) {
    const text = readTextIfExists(candidate, 4500);
    if (text) return text;
  }
  return undefined;
}

export function loadInkosChapter(options: {
  readonly inkosDir: string;
  readonly bookId: string;
  readonly chapterNumber: number;
  readonly previousChapterWindow?: number;
}): LoadedChapter {
  const sourceDir = resolveInkosWorkSourceDir(options.inkosDir, options.bookId);
  const bookJson = JSON.parse(readFileSync(join(sourceDir, "book.json"), "utf-8")) as InkosBookJson;
  const chapters = listInkosChapters(sourceDir);
  const target = chapters.find((c) => c.number === options.chapterNumber);
  if (!target) {
    const available = chapters.map((c) => c.number).join(", ") || "none";
    throw new Error(`Chapter ${options.chapterNumber} not found in "${options.bookId}". Available: ${available}`);
  }

  const raw = readFileSync(target.filePath, "utf-8");
  const { title, body } = stripChapterMarkdownHeader(raw);

  const prevWindow = options.previousChapterWindow ?? 3;
  const previousChapters: PreviousChapterSnippet[] = chapters
    .filter((c) => c.number < options.chapterNumber)
    .slice(-prevWindow)
    .map((c) => {
      const stripped = stripChapterMarkdownHeader(readFileSync(c.filePath, "utf-8"));
      return {
        chapterNumber: c.number,
        title: stripped.title || c.title,
        content: stripped.body,
      };
    });

  const storyContext: BookStoryContext = {
    previousSummaries: loadPreviousSummaries(sourceDir, options.chapterNumber),
    currentState: loadStateSnapshot(sourceDir, options.chapterNumber),
    pendingHooks:
      readTextIfExists(join(sourceDir, "story", "pending_hooks.md"), 3000) ??
      readTextIfExists(join(sourceDir, "story", "state", "hooks.json"), 3000),
    bookRules: readTextIfExists(join(sourceDir, "story", "book_rules.md"), 3500),
    styleGuide: readTextIfExists(join(sourceDir, "story", "style_guide.md"), 3000),
    roleCards: loadRoleCards(sourceDir),
    previousChapters,
  };

  const meta: ChapterMeta = {
    bookId: bookJson.id ?? options.bookId,
    bookTitle: bookJson.title ?? options.bookId,
    genre: bookJson.genre,
    platform: bookJson.platform,
    chapterNumber: target.number,
    chapterTitle: title || target.title,
    sourcePath: target.filePath,
    wordCountMin: bookJson.minChapterLength,
    wordCountTarget: bookJson.chapterWordCount,
    wordCountMax: bookJson.maxChapterLength,
  };

  return {
    meta,
    content: body,
    storyContext,
    adapter: "inkos",
  };
}
