import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type {
  BookStoryContext,
  ChapterMeta,
  LoadedChapter,
  PreviousChapterSnippet,
  RoleRoster,
  RoleRosterEntry,
  StructuredChapterSummary,
  StructuredHookEntry,
  WritingMode,
} from "../types.js";

interface InkosBookJson {
  readonly id?: string;
  readonly title?: string;
  readonly platform?: string;
  readonly genre?: string;
  readonly evalProfile?: string;
  readonly writingMode?: WritingMode;
  readonly chapterWordCount?: number;
  readonly minChapterLength?: number;
  readonly maxChapterLength?: number;
}

interface InkosBookRulesJson {
  readonly forbiddenTerms?: readonly string[];
}

interface InkosChapterSummaryRaw {
  readonly chapter?: number;
  readonly chapterNumber?: number;
  readonly title?: string;
  readonly characters?: string;
  readonly events?: string;
  readonly stateChanges?: string;
  readonly hookActivity?: string;
  readonly mood?: string;
  readonly chapterType?: string;
}

interface InkosHookRaw {
  readonly hookId?: string;
  readonly id?: string;
  readonly startChapter?: number;
  readonly type?: string;
  readonly status?: string;
  readonly lastAdvancedChapter?: number;
  readonly expectedPayoff?: string;
  readonly notes?: string;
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

export interface LoadedInkosArcContext {
  readonly bookId: string;
  readonly bookTitle: string;
  readonly genre?: string;
  readonly evalProfile?: string;
  readonly writingMode?: WritingMode;
  readonly fromChapter: number;
  readonly toChapter: number;
  readonly windowChapters: readonly PreviousChapterSnippet[];
  readonly allChaptersUpToTarget: readonly InkosChapterRef[];
  readonly allSummariesUpToTarget: readonly StructuredChapterSummary[];
  readonly structuredHooks: readonly StructuredHookEntry[];
  readonly roleRoster: RoleRoster;
  readonly outlineDigest?: string;
  readonly dailyIdeas?: string;
  readonly bookRules?: string;
  readonly styleGuide?: string;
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

const DAILY_IDEAS_JOURNAL_MARKER = "<!-- DAILY_IDEAS_JOURNAL_START -->";

/**
 * Read `story/daily_ideas.md` while always preserving the top metadata/update date tag,
 * active `待串联` pool rows, and the newest (tail) dated journal entries when the file grows long.
 */
export function readDailyIdeasTail(filePath: string, maxChars = 4500): string | undefined {
  if (!existsSync(filePath)) return undefined;
  const raw = readFileSync(filePath, "utf-8").trim();
  if (!raw) return undefined;
  if (raw.length <= maxChars) return raw;

  const markerIdx = raw.indexOf(DAILY_IDEAS_JOURNAL_MARKER);
  const journalHeadingMatch = markerIdx === -1
    ? raw.match(/^##\s+(?:二、每日灵感创作区|2\.\s+Daily Journal).*$/m)
    : null;
  const splitIdx = markerIdx !== -1
    ? markerIdx
    : (journalHeadingMatch?.index ?? -1);

  if (splitIdx !== -1) {
    const upper = raw.slice(0, splitIdx).trim();
    const journal = raw.slice(splitIdx).trim();

    // Preserve header/date-tag lines + active pending rows from upper pool
    const upperLines = upper.split(/\r?\n/);
    const headerLines: string[] = [];
    const tableHeaderLines: string[] = [];
    const pendingRows: string[] = [];
    let inTable = false;
    for (const line of upperLines) {
      const trimmed = line.trim();
      if (trimmed.startsWith("|")) {
        inTable = true;
        if (tableHeaderLines.length < 2) {
          tableHeaderLines.push(line);
        } else if (trimmed.includes("待串联") || /pending/i.test(trimmed)) {
          pendingRows.push(line);
        }
      } else if (!inTable) {
        headerLines.push(line);
      }
    }

    const headBudget = Math.min(1800, Math.floor(maxChars * 0.42));
    const upperParts = [
      headerLines.join("\n").trim(),
      pendingRows.length > 0 ? [...tableHeaderLines, ...pendingRows].join("\n") : "",
    ].filter(Boolean);
    let compactUpper = upperParts.join("\n\n").trim();
    if (compactUpper.length > headBudget) {
      compactUpper = `${compactUpper.slice(0, headBudget)}\n...[早期速记行已省略]`;
    }

    const remaining = Math.max(800, maxChars - compactUpper.length - 80);
    let compactJournal = journal;
    if (journal.length > remaining) {
      const journalLines = journal.split(/\r?\n/);
      const titleLines: string[] = [];
      let bodyStart = 0;
      for (let i = 0; i < journalLines.length; i += 1) {
        const line = journalLines[i]!;
        if (line.trim() === DAILY_IDEAS_JOURNAL_MARKER || /^##\s+/.test(line.trim())) {
          titleLines.push(line);
          bodyStart = i + 1;
          if (/^##\s+/.test(line.trim())) break;
        }
      }
      const journalBody = journalLines.slice(bodyStart).join("\n").trim();
      const tailBudget = Math.max(400, remaining - titleLines.join("\n").length - 60);
      const tail = journalBody.length > tailBudget
        ? `...[早期日期灵感已折叠，以下保留最新内容]\n${journalBody.slice(-tailBudget).trimStart()}`
        : journalBody;
      compactJournal = [...titleLines, "", tail].join("\n").trim();
    }

    return `${compactUpper}\n\n${compactJournal}`.trim();
  }

  // Fallback for freeform daily_ideas.md without dual-zone marker: keep head (with date tag) + newest tail
  const headSize = Math.min(600, Math.floor(maxChars * 0.2));
  const tailSize = Math.max(400, maxChars - headSize - 60);
  return `${raw.slice(0, headSize).trimEnd()}\n\n...[中间早期内容已省略，原文共 ${raw.length} 字]\n\n${raw.slice(-tailSize).trimStart()}`;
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

function parseSummariesMarkdownFallback(md: string): StructuredChapterSummary[] {
  const results: StructuredChapterSummary[] = [];
  for (const line of md.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|")) continue;
    const cols = trimmed
      .split("|")
      .slice(1, -1)
      .map((c) => c.trim());
    if (cols.length < 4) continue;
    const num = Number.parseInt(cols[0] ?? "", 10);
    if (!Number.isFinite(num) || num <= 0) continue;
    results.push({
      chapter: num,
      title: cols[1] ?? `第${num}章`,
      characters: cols[2] || undefined,
      events: cols[3] || undefined,
      stateChanges: cols[4] || undefined,
      hookActivity: cols[5] || undefined,
      mood: cols[6] || undefined,
      chapterType: cols[7] || undefined,
    });
  }
  return results.sort((a, b) => a.chapter - b.chapter);
}

function loadAllStructuredSummaries(sourceDir: string, maxChapterInclusive?: number): StructuredChapterSummary[] {
  const jsonPath = join(sourceDir, "story", "state", "chapter_summaries.json");
  let list: StructuredChapterSummary[] = [];

  if (existsSync(jsonPath)) {
    try {
      const parsed = JSON.parse(readFileSync(jsonPath, "utf-8")) as
        | { chapters?: InkosChapterSummaryRaw[]; summaries?: InkosChapterSummaryRaw[] }
        | InkosChapterSummaryRaw[];
      const rawList = Array.isArray(parsed)
        ? parsed
        : (parsed.chapters ?? parsed.summaries ?? []);
      list = rawList
        .map((item): StructuredChapterSummary | undefined => {
          const num = item.chapter ?? item.chapterNumber ?? 0;
          if (!Number.isFinite(num) || num <= 0) return undefined;
          return {
            chapter: num,
            title: item.title ?? `第${num}章`,
            characters: item.characters,
            events: item.events,
            stateChanges: item.stateChanges,
            hookActivity: item.hookActivity,
            mood: item.mood,
            chapterType: item.chapterType,
          };
        })
        .filter((item): item is StructuredChapterSummary => Boolean(item))
        .sort((a, b) => a.chapter - b.chapter);
    } catch {
      list = [];
    }
  }

  if (list.length === 0) {
    const md = readTextIfExists(join(sourceDir, "story", "chapter_summaries.md"));
    if (md) {
      list = parseSummariesMarkdownFallback(md);
    }
  }

  if (maxChapterInclusive !== undefined) {
    return list.filter((item) => item.chapter <= maxChapterInclusive);
  }
  return list;
}

function formatSummariesAsText(summaries: readonly StructuredChapterSummary[]): string[] {
  return summaries.map((item) => {
    const parts = [`第${item.chapter}章《${item.title}》`];
    if (item.events) parts.push(`事件：${item.events}`);
    if (item.stateChanges) parts.push(`状态变化：${item.stateChanges}`);
    if (item.hookActivity) parts.push(`伏笔推进：${item.hookActivity}`);
    return parts.join("\n");
  });
}

function parseHooksMarkdownFallback(md: string): StructuredHookEntry[] {
  const results: StructuredHookEntry[] = [];
  for (const line of md.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|")) continue;
    const cols = trimmed
      .split("|")
      .slice(1, -1)
      .map((c) => c.trim());
    if (cols.length < 5) continue;
    const hookId = cols[0] ?? "";
    if (!hookId || hookId === "hook_id" || /^[-:]+$/.test(hookId)) continue;
    const startChapter = Number.parseInt(cols[1] ?? "0", 10);
    const lastAdvancedChapter = Number.parseInt(cols[4] ?? "0", 10);
    results.push({
      hookId,
      startChapter: Number.isFinite(startChapter) ? startChapter : 0,
      type: cols[2] ?? "",
      status: cols[3] ?? "open",
      lastAdvancedChapter: Number.isFinite(lastAdvancedChapter) ? lastAdvancedChapter : 0,
      expectedPayoff: cols[5] || undefined,
      notes: cols[6] || undefined,
    });
  }
  return results;
}

function loadStructuredHooks(sourceDir: string, snapshotChapter?: number): StructuredHookEntry[] {
  const candidates: string[] = [];
  if (snapshotChapter !== undefined && snapshotChapter > 0) {
    candidates.push(join(sourceDir, "story", "snapshots", String(snapshotChapter), "state", "hooks.json"));
  }
  candidates.push(join(sourceDir, "story", "state", "hooks.json"));

  for (const jsonPath of candidates) {
    if (!existsSync(jsonPath)) continue;
    try {
      const parsed = JSON.parse(readFileSync(jsonPath, "utf-8")) as
        | { hooks?: InkosHookRaw[] }
        | InkosHookRaw[];
      const rawList = Array.isArray(parsed) ? parsed : (parsed.hooks ?? []);
      const mapped = rawList
        .map((h): StructuredHookEntry | undefined => {
          const hookId = h.hookId ?? h.id;
          if (!hookId) return undefined;
          return {
            hookId,
            startChapter: Number.isFinite(h.startChapter) ? h.startChapter! : 0,
            type: h.type ?? "",
            status: h.status ?? "open",
            lastAdvancedChapter: Number.isFinite(h.lastAdvancedChapter) ? h.lastAdvancedChapter! : 0,
            expectedPayoff: h.expectedPayoff,
            notes: h.notes,
          };
        })
        .filter((h): h is StructuredHookEntry => Boolean(h));
      if (mapped.length > 0) return mapped;
    } catch {
      // fall through
    }
  }

  const mdCandidates: string[] = [];
  if (snapshotChapter !== undefined && snapshotChapter > 0) {
    mdCandidates.push(join(sourceDir, "story", "snapshots", String(snapshotChapter), "pending_hooks.md"));
  }
  mdCandidates.push(join(sourceDir, "story", "pending_hooks.md"));
  for (const mdPath of mdCandidates) {
    const md = readTextIfExists(mdPath);
    if (md) {
      const parsed = parseHooksMarkdownFallback(md);
      if (parsed.length > 0) return parsed;
    }
  }
  return [];
}

function buildRoleAliases(name: string): string[] {
  const aliases = new Set<string>([name]);
  // Split Western transliterated names like "伊莱亚斯·万斯" or "马库斯·科尔"
  if (/[·•\s]/.test(name)) {
    const parts = name
      .split(/[·•\s]+/)
      .map((p) => p.trim())
      .filter((p) => p.length >= 2);
    for (const part of parts) {
      aliases.add(part);
    }
  }
  return Array.from(aliases);
}

const RETIRED_ROLE_DIR_RE = /(?:退场|已离职|离职|已淘汰|淘汰|已故|归档|retired|exited|inactive|archive)/i;
const RETIRED_ROLE_STATUS_RE =
  /(?:当前状态|角色状态|在场状态|在职状态|状态|status)\s*[:：]\s*[^\n]{0,16}(?:已离职|已淘汰|已退场|已退出|已出局|已调离|已故|已死亡|retired|exited|inactive)/i;

function loadBookForbiddenTerms(sourceDir: string): string[] | undefined {
  const rulesJsonPath = join(sourceDir, "story", "book_rules.json");
  if (!existsSync(rulesJsonPath)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(rulesJsonPath, "utf-8")) as InkosBookRulesJson;
    if (!Array.isArray(parsed?.forbiddenTerms)) return undefined;
    const cleaned = parsed.forbiddenTerms
      .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
      .map((t) => t.trim());
    return cleaned.length > 0 ? Array.from(new Set(cleaned)) : undefined;
  } catch {
    return undefined;
  }
}

function loadRoleRoster(sourceDir: string): RoleRoster {
  const rolesRoot = join(sourceDir, "story", "roles");
  const primary: RoleRosterEntry[] = [];
  const secondary: RoleRosterEntry[] = [];
  if (!existsSync(rolesRoot)) return { primary, secondary };

  const walk = (dir: string, inheritedTier?: "primary" | "secondary", inheritedRetired = false) => {
    const entries = readdirSync(dir).sort();
    for (const entry of entries) {
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        const lower = entry.toLowerCase();
        const dirRetired = inheritedRetired || RETIRED_ROLE_DIR_RE.test(entry);
        const tier: "primary" | "secondary" | undefined =
          entry.includes("主要") || lower.includes("primary") || lower.includes("main")
            ? "primary"
            : entry.includes("次要") || lower.includes("secondary") || lower.includes("supporting")
              ? "secondary"
              : inheritedTier;
        walk(full, tier, dirRetired);
      } else if (entry.endsWith(".md")) {
        const name = basename(entry, ".md").trim();
        if (!name) continue;
        const tier = inheritedTier ?? "secondary";
        const headText = readTextIfExists(full, 600) ?? "";
        const retired = inheritedRetired || RETIRED_ROLE_STATUS_RE.test(headText);
        const item: RoleRosterEntry = {
          name,
          tier,
          aliases: buildRoleAliases(name),
          ...(retired ? { retired: true } : {}),
        };
        if (tier === "primary") primary.push(item);
        else secondary.push(item);
      }
    }
  };

  walk(rolesRoot);
  return { primary, secondary };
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

function loadOutlineDigest(sourceDir: string, targetChapter: number, maxChars = 4200): string | undefined {
  const framePath = join(sourceDir, "story", "outline", "story_frame.md");
  const volPath = join(sourceDir, "story", "outline", "volume_map.md");

  const blocks: string[] = [];
  const frameText = readTextIfExists(framePath, 1400);
  if (frameText) {
    blocks.push(`### 作品总框架摘要\n${frameText}`);
  }

  const volRaw = readTextIfExists(volPath);
  if (volRaw) {
    // Select sections relevant to current chapter through +30 chapters ahead
    const sections = volRaw.split(/\n(?=###\s+)/);
    const selected: string[] = [];
    for (const sec of sections) {
      const rangeMatch = sec.match(/第\s*(\d+)\s*(?:[–—\-~到至]\s*(\d+))?\s*章/);
      if (!rangeMatch) {
        if (selected.length === 0) selected.push(sec.trim());
        continue;
      }
      const start = Number.parseInt(rangeMatch[1]!, 10);
      const end = rangeMatch[2] ? Number.parseInt(rangeMatch[2]!, 10) : start;
      if (end >= Math.max(1, targetChapter - 6) && start <= targetChapter + 30) {
        selected.push(sec.trim());
      }
    }
    const volDigest = (selected.length > 0 ? selected.join("\n\n") : volRaw).slice(0, 2600);
    blocks.push(`### 邻近及后续卷纲节点（第 ${targetChapter} 章前后）\n${volDigest}`);
  }

  if (blocks.length === 0) return undefined;
  const combined = blocks.join("\n\n");
  return combined.length > maxChars ? `${combined.slice(0, maxChars)}\n...[已截断]` : combined;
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

function loadPendingHooksText(sourceDir: string, chapterNumber: number): string | undefined {
  const priorSnapDir = join(sourceDir, "story", "snapshots", String(Math.max(0, chapterNumber - 1)));
  const candidates = [
    join(priorSnapDir, "pending_hooks.md"),
    join(priorSnapDir, "state", "hooks.json"),
    join(sourceDir, "story", "pending_hooks.md"),
    join(sourceDir, "story", "state", "hooks.json"),
  ];
  for (const candidate of candidates) {
    const text = readTextIfExists(candidate, 3000);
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

  const prevWindow = options.previousChapterWindow ?? 8;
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

  const allPriorSummaries = loadAllStructuredSummaries(sourceDir, options.chapterNumber - 1);
  const recentStructuredSummaries = allPriorSummaries.slice(-8);
  const previousSummariesText =
    recentStructuredSummaries.length > 0
      ? formatSummariesAsText(recentStructuredSummaries.slice(-5))
      : (() => {
          const md = readTextIfExists(join(sourceDir, "story", "chapter_summaries.md"), 6000);
          return md ? [md] : [];
        })();

  const priorSnapChapter = Math.max(0, options.chapterNumber - 1);
  const structuredHooks = loadStructuredHooks(sourceDir, priorSnapChapter);
  const roleRoster = loadRoleRoster(sourceDir);

  const storyContext: BookStoryContext = {
    previousSummaries: previousSummariesText,
    structuredSummaries: recentStructuredSummaries,
    allChapterSummaries: allPriorSummaries,
    currentState: loadStateSnapshot(sourceDir, options.chapterNumber),
    pendingHooks: loadPendingHooksText(sourceDir, options.chapterNumber),
    structuredHooks,
    bookRules: readTextIfExists(join(sourceDir, "story", "book_rules.md"), 3500),
    bookForbiddenTerms: loadBookForbiddenTerms(sourceDir),
    styleGuide: readTextIfExists(join(sourceDir, "story", "style_guide.md"), 3000),
    roleCards: loadRoleCards(sourceDir),
    roleRoster,
    outlineDigest: loadOutlineDigest(sourceDir, options.chapterNumber),
    dailyIdeas: readDailyIdeasTail(join(sourceDir, "story", "daily_ideas.md"), 4500),
    previousChapters,
  };

  const writingMode: WritingMode =
    bookJson.writingMode === "outline" ? "outline" : "discovery";

  const meta: ChapterMeta = {
    bookId: bookJson.id ?? options.bookId,
    bookTitle: bookJson.title ?? options.bookId,
    genre: bookJson.genre,
    platform: bookJson.platform,
    evalProfile: bookJson.evalProfile?.trim() || undefined,
    writingMode,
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

export function loadInkosArcContext(options: {
  readonly inkosDir: string;
  readonly bookId: string;
  readonly toChapter?: number;
  readonly window?: number;
}): LoadedInkosArcContext {
  const sourceDir = resolveInkosWorkSourceDir(options.inkosDir, options.bookId);
  const bookJson = JSON.parse(readFileSync(join(sourceDir, "book.json"), "utf-8")) as InkosBookJson;
  const allChapters = listInkosChapters(sourceDir);
  if (allChapters.length === 0) {
    throw new Error(`No chapters found in "${options.bookId}".`);
  }

  const latestChapter = allChapters[allChapters.length - 1]!.number;
  const toChapter = options.toChapter ?? latestChapter;
  const upToTarget = allChapters.filter((c) => c.number <= toChapter);
  if (upToTarget.length === 0) {
    throw new Error(`No chapters found <= ${toChapter} in "${options.bookId}".`);
  }

  const windowSize = Math.max(2, options.window ?? 6);
  const windowRefs = upToTarget.slice(-windowSize);
  const fromChapter = windowRefs[0]!.number;
  const actualToChapter = windowRefs[windowRefs.length - 1]!.number;

  const windowChapters: PreviousChapterSnippet[] = windowRefs.map((c) => {
    const stripped = stripChapterMarkdownHeader(readFileSync(c.filePath, "utf-8"));
    return {
      chapterNumber: c.number,
      title: stripped.title || c.title,
      content: stripped.body,
    };
  });

  const snapshotChapter = actualToChapter < latestChapter ? actualToChapter : undefined;
  const allSummariesUpToTarget = loadAllStructuredSummaries(sourceDir, actualToChapter);
  const structuredHooks = loadStructuredHooks(sourceDir, snapshotChapter);
  const roleRoster = loadRoleRoster(sourceDir);

  const writingMode: WritingMode =
    bookJson.writingMode === "outline" ? "outline" : "discovery";

  return {
    bookId: bookJson.id ?? options.bookId,
    bookTitle: bookJson.title ?? options.bookId,
    genre: bookJson.genre,
    evalProfile: bookJson.evalProfile?.trim() || undefined,
    writingMode,
    fromChapter,
    toChapter: actualToChapter,
    windowChapters,
    allChaptersUpToTarget: upToTarget,
    allSummariesUpToTarget,
    structuredHooks,
    roleRoster,
    outlineDigest: loadOutlineDigest(sourceDir, actualToChapter),
    dailyIdeas: readDailyIdeasTail(join(sourceDir, "story", "daily_ideas.md"), 4500),
    bookRules: readTextIfExists(join(sourceDir, "story", "book_rules.md"), 2500),
    styleGuide: readTextIfExists(join(sourceDir, "story", "style_guide.md"), 2500),
  };
}
