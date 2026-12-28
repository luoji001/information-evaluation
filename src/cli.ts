#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import {
  listInkosBooks,
  listInkosChapterRevisions,
  listInkosChapters,
  loadInkosArcContext,
  loadInkosChapter,
  resolveInkosWorkSourceDir,
} from "./adapters/inkos.js";
import { listStandaloneDirectoryChapters, loadStandaloneFile } from "./adapters/standalone.js";
import { runBlindCompare } from "./compare/blind-compare.js";
import {
  REPO_ROOT,
  type JudgePreset,
  listRubricProfiles,
  loadDotEnvIfExists,
  loadFatigueLexicon,
  loadNoAiLexicon,
  loadRubricProfile,
  resolveRuntimeLlmConfig,
} from "./config/loader.js";
import { createLlmClient } from "./llm/factory.js";
import { runCalibration } from "./pipeline/calibrate.js";
import { evaluateArc } from "./pipeline/evaluate-arc.js";
import { evaluateBook } from "./pipeline/evaluate-book.js";
import { evaluateChapter } from "./pipeline/evaluate-chapter.js";
import {
  resolveInkosEvaluationDir,
  rollupInkosBookSummaryFromSyncedChapters,
  syncArcEvaluationToInkos,
  syncBookEvaluationToInkos,
  syncChapterEvaluationToInkos,
  syncCompareEvaluationToInkos,
} from "./reporters/inkos-sync.js";
import {
  renderArcMarkdown,
  renderBookMarkdown,
  renderChapterMarkdown,
  renderCompareMarkdown,
} from "./reporters/markdown.js";
import {
  renderArcTerminal,
  renderBookTerminal,
  renderChapterTerminal,
  renderCompareTerminal,
} from "./reporters/terminal.js";
import { writeRunArtifacts } from "./reporters/writer.js";
import type {
  ArcEvaluationResult,
  BookEvaluationResult,
  ChapterEvaluationResult,
  LoadedChapter,
  ProviderName,
} from "./types.js";

interface ParsedFlags {
  readonly positionals: string[];
  readonly flags: Record<string, string | boolean>;
}

function parseArgv(argv: string[]): ParsedFlags {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (!arg.startsWith("-")) {
      positionals.push(arg);
      continue;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq > 0) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("-")) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg === "-h") {
      flags.help = true;
    }
  }
  return { positionals, flags };
}

function strFlag(flags: Record<string, string | boolean>, key: string): string | undefined {
  const val = flags[key];
  return typeof val === "string" ? val : undefined;
}

function numFlag(flags: Record<string, string | boolean>, key: string): number | undefined {
  const val = strFlag(flags, key);
  if (!val) return undefined;
  const n = Number.parseInt(val, 10);
  if (!Number.isFinite(n)) throw new Error(`Invalid integer for --${key}: ${val}`);
  return n;
}

function boolFlag(flags: Record<string, string | boolean>, key: string): boolean {
  return flags[key] === true || flags[key] === "true";
}

function resolveDefaultInkosDir(flags: Record<string, string | boolean>): string {
  const explicit = strFlag(flags, "inkos-dir");
  if (explicit) return resolve(explicit);
  const envDir = process.env.EVAL_INKOS_DIR?.trim();
  if (envDir) return resolve(REPO_ROOT, envDir);
  return resolve(REPO_ROOT, "../information-novle-harness/novels");
}

function resolveProvider(flags: Record<string, string | boolean>): ProviderName | undefined {
  const raw = strFlag(flags, "provider")?.toLowerCase();
  if (!raw) return undefined;
  if (raw === "agy" || raw === "gemini") return raw;
  throw new Error(`Unsupported --provider "${raw}". Use "agy" or "gemini".`);
}

function resolvePreset(flags: Record<string, string | boolean>): JudgePreset | undefined {
  const raw = strFlag(flags, "preset")?.toLowerCase();
  if (!raw) return undefined;
  if (raw === "default" || raw === "cross-family") return raw;
  throw new Error(`Unsupported --preset "${raw}". Use "default" or "cross-family".`);
}

function printHelp(): void {
  console.log(`information-evaluation — 中文小说独立评测 Harness (CLI)

用法:
  pnpm eval <command> [选项]

命令:
  chapter     单章质量验收（L1确定性机审 + L2四Pass深度裁判：追读/逻辑/文采/总编裁决）
  arc         区间弧光健康体检（跨章套娃/意象冷却/角色与伏笔失衡 + 产出写前纠偏单 arc-steering-latest.md）
  compare     改稿前后正反双序盲评（AB + BA，防越改越平）
  book        整书/区间批量体检与高频通病汇总（支持 --incremental 复用未改章缓存，≥3章默认附带弧光体检）
  rollup      零 Token 从已同步的 chapters/*.json 重新汇总刷新 book-latest.{json,md}
  calibrate   使用 Golden 基准样本集校验评测系统的排序区分度与缺陷召回率
  sync        将已落盘的 runs/<runId>/result.json 同步到 InkOS .inkos/evaluations/<bookId>/
  models      查看当前裁判通道（默认本地 agy CLI）可用模型列表与分 Pass 路由
  profiles    查看内置题材 Rubric 档位
  books       列出 InkOS 工作区中可评测的书籍与章数

常用选项:
  --inkos-dir <dir>    InkOS 小说目录（默认读取 EVAL_INKOS_DIR 或 ../information-novle-harness/novels）
  --book <bookId>      InkOS 书籍 ID（如：高墙与蜂群 / 大景第一县令）
  --chapter <n>        章号（整数）
  --window <n>         区间弧光体检窗口章数（用于 arc，默认 6）
  --incremental        运行 book 时复用正文未变章节的已有评测缓存（0 Token 跳过已评章）
  --no-arc             运行 book 命令时跳过末尾区间弧光体检
  --manifest <path>    Golden 校准清单路径（用于 calibrate，默认 datasets/golden/manifest.l1.json）
  --file <path>        独立单章 .md/.txt 文件路径（不依赖 InkOS）
  --dir <path>         独立章节目录（用于 book 命令）
  --v1 <path>          旧版章节文件（用于 compare）
  --v2 <path>          新版章节文件（用于 compare）
  --from <n>           起始章号（用于 book，默认第 1 章）
  --to <n>             结束章号（用于 book，默认最后一章）
  --profile <id>       题材档位：auto / default / tomato-lishi / tomato-scifi / workplace-survival（默认 auto，优先读 book.json 的 evalProfile）
  --l1-only            仅运行 L1 确定性代码机审（0 Token，秒出结果）
  --provider <name>    裁判通道：agy（默认）或 gemini
  --preset <name>      裁判路由预设：default（单模型）或 cross-family（Claude 评追读/文采 + Gemini 评逻辑/弧光）
  --model <slug>       覆盖默认裁判模型（如 gemini-4-neon-high / gemini-4-neon-medium / claude-sonnet-5-5-medium）
  --concurrency <n>    L2 Pass 1-3 并发度（agy 默认 1，gemini 默认 3）
  --out-dir <dir>      自定义报告落盘目录（默认 ./runs）
  --no-save            不落盘 result.json / report.md（同时跳过 InkOS 同步）
  --no-sync            仅落盘到 ./runs，不同步写入 <inkosDir>/.inkos/evaluations/<bookId>/
  --run <runId>        指定 runs/ 下的已有 runId（用于 sync 命令）
  --json               在 stdout 直接输出纯 JSON（便于脚本/门禁集成）

示例:
  pnpm eval chapter --book 高墙与蜂群 --chapter 5 --l1-only
  pnpm eval chapter --book 高墙与蜂群 --chapter 5
  pnpm eval compare --book 高墙与蜂群 --chapter 1
  pnpm eval book --book 高墙与蜂群 --from 1 --to 5 --l1-only
  pnpm eval models
`);
}

async function cmdChapter(flags: Record<string, string | boolean>): Promise<void> {
  const file = strFlag(flags, "file");
  const book = strFlag(flags, "book");
  const chapterNum = numFlag(flags, "chapter");
  const l1Only = boolFlag(flags, "l1-only");
  const jsonOnly = boolFlag(flags, "json");
  const noSave = boolFlag(flags, "no-save");
  const noSync = boolFlag(flags, "no-sync");
  const inkosDir = book ? resolveDefaultInkosDir(flags) : undefined;

  let loaded: LoadedChapter;
  if (file) {
    const prevRaw = strFlag(flags, "prev");
    const previousFiles = prevRaw ? prevRaw.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
    loaded = loadStandaloneFile({
      filePath: file,
      genre: strFlag(flags, "genre"),
      bookTitle: strFlag(flags, "title"),
      chapterNumber: chapterNum,
      previousFiles,
    });
  } else if (book && chapterNum !== undefined && inkosDir) {
    loaded = loadInkosChapter({
      inkosDir,
      bookId: book,
      chapterNumber: chapterNum,
    });
  } else {
    throw new Error("请提供 --file <path>，或提供 --book <bookId> --chapter <n>");
  }

  const profile = loadRubricProfile(
    strFlag(flags, "profile"),
    loaded.meta.genre ?? loaded.meta.bookTitle,
    loaded.meta.evalProfile,
  );
  const lexicon = loadNoAiLexicon(strFlag(flags, "lexicon"));
  const fatigueLexicon = loadFatigueLexicon(strFlag(flags, "fatigue-lexicon"));

  const llmConfig = resolveRuntimeLlmConfig({
    provider: resolveProvider(flags),
    preset: resolvePreset(flags),
    model: strFlag(flags, "model"),
    agyCommand: strFlag(flags, "agy-command"),
    timeoutMs: numFlag(flags, "timeout-ms"),
  });
  const client = l1Only ? undefined : createLlmClient(llmConfig);

  const result = await evaluateChapter({
    chapter: loaded,
    profile,
    lexicon,
    fatigueLexicon,
    mode: l1Only ? "l1-only" : "full",
    client,
    llmConfig,
    concurrency: numFlag(flags, "concurrency"),
    onProgress: jsonOnly ? undefined : (stage) => console.error(`[eval] ${stage}`),
  });

  const md = renderChapterMarkdown(result);
  const saved = noSave
    ? undefined
    : writeRunArtifacts({
        runId: result.runId,
        jsonPayload: result,
        markdown: md,
        outDir: strFlag(flags, "out-dir"),
      });

  const synced =
    !noSave && !noSync && book && inkosDir
      ? syncChapterEvaluationToInkos({
          inkosDir,
          bookId: book,
          result,
        })
      : undefined;

  if (jsonOnly) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const destNote = [saved?.dir, synced ? `InkOS同步: ${synced.reviseBriefPath}` : undefined]
      .filter(Boolean)
      .join(" | ");
    console.log(renderChapterTerminal(result, destNote || undefined));
  }

  process.exitCode = result.verdict.exitCode;
}

async function cmdCompare(flags: Record<string, string | boolean>): Promise<void> {
  const v1Path = strFlag(flags, "v1");
  const v2Path = strFlag(flags, "v2");
  const book = strFlag(flags, "book");
  const chapterNum = numFlag(flags, "chapter");
  const jsonOnly = boolFlag(flags, "json");
  const noSave = boolFlag(flags, "no-save");
  const noSync = boolFlag(flags, "no-sync");
  const inkosDir = book ? resolveDefaultInkosDir(flags) : undefined;

  let v1: LoadedChapter;
  let v2: LoadedChapter;
  let v1Label: string;
  let v2Label: string;

  if (v1Path && v2Path) {
    v1 = loadStandaloneFile({ filePath: v1Path, genre: strFlag(flags, "genre") });
    v2 = loadStandaloneFile({ filePath: v2Path, genre: strFlag(flags, "genre") });
    v1Label = basename(v1Path);
    v2Label = basename(v2Path);
  } else if (book && chapterNum !== undefined && inkosDir) {
    const sourceDir = resolveInkosWorkSourceDir(inkosDir, book);
    const revisions = listInkosChapterRevisions(sourceDir, chapterNum);
    if (revisions.length === 0) {
      throw new Error(`书籍 "${book}" 第 ${chapterNum} 章在 chapters/.versions/ 中没有历史版本快照可供对比。`);
    }
    const latestRev = revisions[revisions.length - 1]!;
    v2 = loadInkosChapter({ inkosDir, bookId: book, chapterNumber: chapterNum });
    v1 = loadStandaloneFile({
      filePath: latestRev.filePath,
      genre: v2.meta.genre,
      bookTitle: v2.meta.bookTitle,
      chapterNumber: chapterNum,
    });
    v1Label = `revision:${latestRev.id}`;
    v2Label = `current:第${chapterNum}章`;
  } else {
    throw new Error("请提供 --v1 <path> --v2 <path>，或提供 --book <bookId> --chapter <n> 自动对比最近修订快照与当前稿");
  }

  const profile = loadRubricProfile(
    strFlag(flags, "profile"),
    v2.meta.genre ?? v2.meta.bookTitle,
    v2.meta.evalProfile,
  );
  const lexicon = loadNoAiLexicon(strFlag(flags, "lexicon"));
  const llmConfig = resolveRuntimeLlmConfig({
    provider: resolveProvider(flags),
    preset: resolvePreset(flags),
    model: strFlag(flags, "model"),
    agyCommand: strFlag(flags, "agy-command"),
    timeoutMs: numFlag(flags, "timeout-ms"),
  });
  const client = createLlmClient(llmConfig);

  const result = await runBlindCompare({
    v1,
    v2,
    v1Label,
    v2Label,
    profile,
    lexicon,
    client,
    llmConfig,
    onProgress: jsonOnly ? undefined : (stage) => console.error(`[compare] ${stage}`),
  });

  const md = renderCompareMarkdown(result);
  const saved = noSave
    ? undefined
    : writeRunArtifacts({
        runId: result.runId,
        jsonPayload: result,
        markdown: md,
        outDir: strFlag(flags, "out-dir"),
      });

  const synced =
    !noSave && !noSync && book && inkosDir && chapterNum !== undefined
      ? syncCompareEvaluationToInkos({
          inkosDir,
          bookId: book,
          chapterNumber: chapterNum,
          result,
        })
      : undefined;

  if (jsonOnly) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const destNote = [saved?.dir, synced ? `InkOS同步: ${synced.mdPath}` : undefined]
      .filter(Boolean)
      .join(" | ");
    console.log(renderCompareTerminal(result, destNote || undefined));
  }

  if (result.finalWinner === "V1") process.exitCode = 2;
}

async function cmdBook(flags: Record<string, string | boolean>): Promise<void> {
  const book = strFlag(flags, "book");
  const dir = strFlag(flags, "dir");
  const fromNum = numFlag(flags, "from") ?? 1;
  const toNum = numFlag(flags, "to") ?? Number.MAX_SAFE_INTEGER;
  const l1Only = boolFlag(flags, "l1-only");
  const jsonOnly = boolFlag(flags, "json");
  const noSave = boolFlag(flags, "no-save");
  const noSync = boolFlag(flags, "no-sync");
  const inkosDir = book ? resolveDefaultInkosDir(flags) : undefined;

  let chapters: LoadedChapter[] = [];
  let bookId = "";
  let bookTitle = "";
  let genreHint: string | undefined = strFlag(flags, "genre");
  let bookEvalProfile: string | undefined;

  if (book && inkosDir) {
    const sourceDir = resolveInkosWorkSourceDir(inkosDir, book);
    const refs = listInkosChapters(sourceDir).filter((c) => c.number >= fromNum && c.number <= toNum);
    if (refs.length === 0) {
      throw new Error(`书籍 "${book}" 在区间 [${fromNum}, ${toNum}] 内没有章节`);
    }
    chapters = refs.map((ref) =>
      loadInkosChapter({ inkosDir, bookId: book, chapterNumber: ref.number }),
    );
    bookId = chapters[0]!.meta.bookId ?? book;
    bookTitle = chapters[0]!.meta.bookTitle ?? book;
    genreHint = genreHint ?? chapters[0]!.meta.genre;
    bookEvalProfile = chapters[0]!.meta.evalProfile;
  } else if (dir) {
    const refs = listStandaloneDirectoryChapters(dir).filter((c) => c.number >= fromNum && c.number <= toNum);
    if (refs.length === 0) {
      throw new Error(`目录 "${dir}" 在区间 [${fromNum}, ${toNum}] 内没有 .md/.txt 章节`);
    }
    chapters = refs.map((ref, idx) =>
      loadStandaloneFile({
        filePath: ref.filePath,
        genre: genreHint,
        bookTitle: strFlag(flags, "title") ?? basename(resolve(dir)),
        chapterNumber: ref.number,
        previousFiles: refs.slice(Math.max(0, idx - 3), idx).map((r) => r.filePath),
      }),
    );
    bookId = basename(resolve(dir));
    bookTitle = strFlag(flags, "title") ?? bookId;
  } else {
    throw new Error("请提供 --book <bookId> 或 --dir <path>");
  }

  const profile = loadRubricProfile(strFlag(flags, "profile"), genreHint ?? bookTitle, bookEvalProfile);
  const lexicon = loadNoAiLexicon(strFlag(flags, "lexicon"));
  const fatigueLexicon = loadFatigueLexicon(strFlag(flags, "fatigue-lexicon"));
  const noArc = boolFlag(flags, "no-arc");
  const incremental = boolFlag(flags, "incremental");
  const cacheDir =
    incremental && book && inkosDir
      ? join(resolveInkosEvaluationDir(inkosDir, book), "chapters")
      : undefined;
  const windowArg = numFlag(flags, "window") ?? profile.arcThresholds?.windowChapters ?? 6;
  const arcContext =
    !noArc && book && inkosDir && chapters.length >= 3
      ? loadInkosArcContext({
          inkosDir,
          bookId: book,
          toChapter: chapters[chapters.length - 1]!.meta.chapterNumber,
          window: Math.min(windowArg, chapters.length),
        })
      : undefined;

  const llmConfig = resolveRuntimeLlmConfig({
    provider: resolveProvider(flags),
    preset: resolvePreset(flags),
    model: strFlag(flags, "model"),
    agyCommand: strFlag(flags, "agy-command"),
    timeoutMs: numFlag(flags, "timeout-ms"),
  });
  const client = l1Only ? undefined : createLlmClient(llmConfig);

  const result = await evaluateBook({
    bookId,
    bookTitle,
    chapters,
    profile,
    lexicon,
    fatigueLexicon,
    arcContext,
    includeArcAudit: !noArc && chapters.length >= 3,
    incremental,
    cacheDir,
    mode: l1Only ? "l1-only" : "full",
    client,
    llmConfig,
    concurrency: numFlag(flags, "concurrency"),
    onProgress: jsonOnly ? undefined : (stage) => console.error(`[book] ${stage}`),
  });

  const md = renderBookMarkdown(result);
  const saved = noSave
    ? undefined
    : writeRunArtifacts({
        runId: result.runId,
        jsonPayload: result,
        markdown: md,
        outDir: strFlag(flags, "out-dir"),
      });

  const synced =
    !noSave && !noSync && book && inkosDir
      ? syncBookEvaluationToInkos({
          inkosDir,
          bookId: book,
          result,
        })
      : undefined;

  if (jsonOnly) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const destNote = [saved?.dir, synced ? `InkOS同步: ${synced.baseDir}` : undefined]
      .filter(Boolean)
      .join(" | ");
    console.log(renderBookTerminal(result, destNote || undefined));
  }
}

async function cmdArc(flags: Record<string, string | boolean>): Promise<void> {
  const book = strFlag(flags, "book");
  if (!book) {
    throw new Error("请提供 --book <bookId> 以执行区间弧光体检");
  }
  const inkosDir = resolveDefaultInkosDir(flags);
  const toChapter = numFlag(flags, "to");
  const l1Only = boolFlag(flags, "l1-only");
  const jsonOnly = boolFlag(flags, "json");
  const noSave = boolFlag(flags, "no-save");
  const noSync = boolFlag(flags, "no-sync");

  const tempContext = loadInkosArcContext({
    inkosDir,
    bookId: book,
    toChapter,
    window: numFlag(flags, "window") ?? 6,
  });
  const profile = loadRubricProfile(
    strFlag(flags, "profile"),
    tempContext.genre ?? tempContext.bookTitle,
    tempContext.evalProfile,
  );
  const desiredWindow = numFlag(flags, "window") ?? profile.arcThresholds?.windowChapters ?? 6;
  const context =
    desiredWindow === tempContext.windowChapters.length
      ? tempContext
      : loadInkosArcContext({
          inkosDir,
          bookId: book,
          toChapter,
          window: desiredWindow,
        });

  const fatigueLexicon = loadFatigueLexicon(strFlag(flags, "fatigue-lexicon"));
  const llmConfig = resolveRuntimeLlmConfig({
    provider: resolveProvider(flags),
    preset: resolvePreset(flags),
    model: strFlag(flags, "model"),
    agyCommand: strFlag(flags, "agy-command"),
    timeoutMs: numFlag(flags, "timeout-ms"),
  });
  const client = l1Only ? undefined : createLlmClient(llmConfig);

  const result = await evaluateArc({
    context,
    profile,
    fatigueLexicon,
    mode: l1Only ? "l1-only" : "full",
    client,
    llmConfig,
    onProgress: jsonOnly ? undefined : (stage) => console.error(`[arc] ${stage}`),
  });

  const md = renderArcMarkdown(result);
  const saved = noSave
    ? undefined
    : writeRunArtifacts({
        runId: result.runId,
        jsonPayload: result,
        markdown: md,
        outDir: strFlag(flags, "out-dir"),
      });

  const synced =
    !noSave && !noSync
      ? syncArcEvaluationToInkos({
          inkosDir,
          bookId: book,
          result,
        })
      : undefined;

  if (jsonOnly) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const destNote = [saved?.dir, synced ? `写前纠偏同步: ${synced.steeringBriefPath}` : undefined]
      .filter(Boolean)
      .join(" | ");
    console.log(renderArcTerminal(result, destNote || undefined));
  }
}

function cmdSync(flags: Record<string, string | boolean>): void {
  const runId = strFlag(flags, "run");
  if (!runId) {
    throw new Error("请提供 --run <runId>（位于 ./runs/<runId>/result.json）");
  }
  const baseRunsDir = strFlag(flags, "out-dir") ? resolve(strFlag(flags, "out-dir")!) : join(REPO_ROOT, "runs");
  const jsonPath = join(baseRunsDir, runId, "result.json");
  if (!existsSync(jsonPath)) {
    throw new Error(`找不到评测结果文件: ${jsonPath}`);
  }
  const parsed = JSON.parse(readFileSync(jsonPath, "utf-8")) as
    | BookEvaluationResult
    | ChapterEvaluationResult
    | ArcEvaluationResult;
  const inkosDir = resolveDefaultInkosDir(flags);

  if ("steeringBrief" in parsed && "fatigue" in parsed) {
    const bookId = strFlag(flags, "book") ?? parsed.bookId;
    if (!bookId) throw new Error("无法识别 bookId，请通过 --book <bookId> 指定");
    const synced = syncArcEvaluationToInkos({ inkosDir, bookId, result: parsed });
    console.log(`已同步区间弧光体检 (第 ${parsed.fromChapter}–${parsed.toChapter} 章) -> ${synced.baseDir}`);
    console.log(`  - ${synced.jsonPath}`);
    console.log(`  - ${synced.mdPath}`);
    console.log(`  - ${synced.steeringBriefPath}`);
    console.log(`  - ${synced.cooldownMotifsPath}`);
    return;
  }

  if ("chapters" in parsed && Array.isArray(parsed.chapters)) {
    const bookId = strFlag(flags, "book") ?? parsed.bookId;
    if (!bookId) throw new Error("无法识别 bookId，请通过 --book <bookId> 指定");
    const synced = syncBookEvaluationToInkos({ inkosDir, bookId, result: parsed });
    console.log(`已同步整书评测 (${synced.chapterCount} 章) -> ${synced.baseDir}`);
    console.log(`  - ${synced.bookJsonPath}`);
    console.log(`  - ${synced.bookMdPath}`);
    console.log(`  - ${join(synced.baseDir, "chapters/<000N>.{json,md,revise-brief.md}")}`);
    return;
  }

  if ("chapter" in parsed && parsed.chapter) {
    const bookId = strFlag(flags, "book") ?? parsed.chapter.bookId;
    if (!bookId) throw new Error("无法识别 bookId，请通过 --book <bookId> 指定");
    const synced = syncChapterEvaluationToInkos({ inkosDir, bookId, result: parsed });
    console.log(`已同步单章评测 -> ${synced.baseDir}`);
    console.log(`  - ${synced.jsonPath}`);
    console.log(`  - ${synced.mdPath}`);
    console.log(`  - ${synced.reviseBriefPath}`);
    return;
  }

  throw new Error(`暂不支持同步该类型的 result.json: ${jsonPath}`);
}

function cmdRollup(flags: Record<string, string | boolean>): void {
  const book = strFlag(flags, "book");
  if (!book) {
    throw new Error("请提供 --book <bookId> 以汇总已同步的章节评测结果");
  }
  const inkosDir = resolveDefaultInkosDir(flags);
  const res = rollupInkosBookSummaryFromSyncedChapters({ inkosDir, bookId: book });
  if (!res) {
    throw new Error(`未在 ${resolveInkosEvaluationDir(inkosDir, book)}/chapters 找到已同步的章节 JSON`);
  }
  const r = res.result;
  console.log(
    `已刷新整书汇总《${r.bookTitle}》（${r.chapterCount} 章，PASS=${r.passCount} REVISE=${r.reviseCount} REJECT=${r.rejectCount}，均分=${r.averages.overall}）`,
  );
  console.log(`  - ${res.bookJsonPath}`);
  console.log(`  - ${res.bookMdPath}`);
}

async function cmdCalibrate(flags: Record<string, string | boolean>): Promise<void> {
  const manifestPath = strFlag(flags, "manifest") ?? join(REPO_ROOT, "datasets/golden/manifest.l1.json");
  const l1Only = boolFlag(flags, "l1-only") || (!flags.model && !flags.preset && manifestPath.endsWith(".l1.json"));
  const jsonOnly = boolFlag(flags, "json");

  const llmConfig = resolveRuntimeLlmConfig({
    provider: resolveProvider(flags),
    preset: resolvePreset(flags),
    model: strFlag(flags, "model"),
    agyCommand: strFlag(flags, "agy-command"),
    timeoutMs: numFlag(flags, "timeout-ms"),
  });
  const client = l1Only ? undefined : createLlmClient(llmConfig);

  const report = await runCalibration({
    manifestPath,
    mode: l1Only ? "l1-only" : "full",
    client,
    llmConfig,
    concurrency: numFlag(flags, "concurrency"),
    onProgress: jsonOnly ? undefined : (stage) => console.error(`[calibrate] ${stage}`),
  });

  if (jsonOnly) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`\nGolden 校准报告 (${report.mode}) — ${report.passed ? "✅ PASS" : "❌ DRIFT DETECTED"}`);
    console.log(`样本分差跨度: ${report.scoreSpread} 分 | 清单: ${report.manifestPath}\n`);
    for (const s of report.sampleChecks) {
      console.log(
        `  ${s.passed ? "✓" : "✗"} ${s.id.padEnd(18, " ")} | ${s.status.padEnd(6, " ")} | 总分:${String(s.overallScore).padStart(4, " ")} | L1:${String(s.l1Score).padStart(4, " ")} | AI味:${String(s.noaiScore).padStart(5, " ")} | ${s.label}`,
      );
      for (const f of s.failures) {
        console.log(`      ↳ 失败: ${f}`);
      }
    }
    if (report.orderChecks.length > 0) {
      console.log("\n相对排序断言:");
      for (const o of report.orderChecks) {
        console.log(
          `  ${o.passed ? "✓" : "✗"} ${o.higherId} (${o.higherScore}) > ${o.lowerId} (${o.lowerScore}) | 实际分差=${o.actualGap} (要求 ≥ ${o.minGap})`,
        );
      }
    }
  }

  if (!report.passed) process.exitCode = 2;
}

async function cmdModels(flags: Record<string, string | boolean>): Promise<void> {
  const llmConfig = resolveRuntimeLlmConfig({
    provider: resolveProvider(flags),
    preset: resolvePreset(flags),
    agyCommand: strFlag(flags, "agy-command"),
  });
  const client = createLlmClient(llmConfig);
  const models = await client.listModels();
  console.log(`Provider: ${llmConfig.provider} | Preset: ${llmConfig.preset} | 默认模型: ${llmConfig.model}`);
  console.log(
    `分 Pass 路由: 追读=${llmConfig.passModels.retention} | 逻辑=${llmConfig.passModels.logic} | 文采=${llmConfig.passModels.prose} | 总编=${llmConfig.passModels.verdict} | 弧光=${llmConfig.passModels.arc}\n`,
  );
  for (const m of models) {
    console.log(`  ${m.id.padEnd(32, " ")} ${m.name}`);
  }
}

function cmdProfiles(): void {
  const profiles = listRubricProfiles();
  for (const p of profiles) {
    const styleTag = p.narrativeStyle ?? "commercial-serial";
    console.log(
      `${p.id.padEnd(20, " ")} ${p.name} [${styleTag}] | 权重(追读/逻辑/文采/L1)=${p.weights.retention}/${p.weights.logic}/${p.weights.prose}/${p.weights.craftL1} | 放行线=${p.thresholds.passOverall}`,
    );
    console.log(`                     ${p.description}`);
  }
}

function cmdBooks(flags: Record<string, string | boolean>): void {
  const inkosDir = resolveDefaultInkosDir(flags);
  const books = listInkosBooks(inkosDir);
  if (books.length === 0) {
    console.log(`未在 ${inkosDir} 中找到 InkOS 书籍。`);
    return;
  }
  console.log(`InkOS 工作区: ${inkosDir}\n`);
  for (const bookId of books) {
    const sourceDir = resolveInkosWorkSourceDir(inkosDir, bookId);
    const chs = listInkosChapters(sourceDir);
    console.log(`  ${bookId} (${chs.length} 章: ${chs.map((c) => c.number).join(", ")})`);
  }
}

async function main(): Promise<void> {
  loadDotEnvIfExists();
  const { positionals, flags } = parseArgv(process.argv.slice(2));
  const cmd = positionals[0];

  if (!cmd || cmd === "help" || boolFlag(flags, "help")) {
    printHelp();
    return;
  }

  if (cmd === "chapter") await cmdChapter(flags);
  else if (cmd === "arc") await cmdArc(flags);
  else if (cmd === "compare") await cmdCompare(flags);
  else if (cmd === "book") await cmdBook(flags);
  else if (cmd === "rollup") cmdRollup(flags);
  else if (cmd === "calibrate") await cmdCalibrate(flags);
  else if (cmd === "sync") cmdSync(flags);
  else if (cmd === "models") await cmdModels(flags);
  else if (cmd === "profiles") cmdProfiles();
  else if (cmd === "books") cmdBooks(flags);
  else {
    throw new Error(`未知命令: "${cmd}"。运行 pnpm eval --help 查看用法。`);
  }
}

main().catch((err) => {
  console.error(`[error] ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
