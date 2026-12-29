import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadInkosArcContext, loadInkosChapter, readDailyIdeasTail } from "../src/adapters/inkos.js";
import { analyzeArcFatigueForChapter } from "../src/analyzers/arc-fatigue.js";
import { runL1Analysis } from "../src/analyzers/index.js";
import {
  loadFatigueLexicon,
  loadNoAiLexicon,
  loadRubricProfile,
  resolveEffectiveFatigueLexicon,
} from "../src/config/loader.js";
import { buildArcAuditPrompt, buildLogicPrompt, buildRetentionPrompt } from "../src/judges/prompts.js";
import { buildArcSteeringBrief } from "../src/pipeline/evaluate-arc.js";
import type { LoadedChapter, PreviousChapterSnippet } from "../src/types.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Multi-genre decoupling", () => {
  it("prioritizes explicit CLI profile > book.json evalProfile > longest genreHint > default", () => {
    // Book explicitly declares workplace-survival even when genre mentions AI
    expect(loadRubricProfile(undefined, "AI时代底层职场生存", "workplace-survival").id).toBe("workplace-survival");
    expect(loadRubricProfile("auto", "近未来硬核科幻", "workplace-survival").id).toBe("workplace-survival");
    // Explicit CLI override wins over book.json
    expect(loadRubricProfile("tomato-scifi", "职场生存", "workplace-survival").id).toBe("tomato-scifi");
    // Fallback without evalProfile still resolves cleanly
    expect(loadRubricProfile(undefined, "AI时代职场生存").id).toBe("workplace-survival");
    expect(loadRubricProfile(undefined, "近未来硬核科幻").id).toBe("tomato-scifi");
    expect(loadRubricProfile(undefined, "历史架空").id).toBe("tomato-lishi");
    expect(loadRubricProfile(undefined, "未知小众类型").id).toBe("default");
  });

  it("isolates L1 fatigue clusters and domainKeepWords per rubric profile", () => {
    const baseFatigue = loadFatigueLexicon();
    const scifiProfile = loadRubricProfile("tomato-scifi");
    const workplaceProfile = loadRubricProfile("workplace-survival");

    const scifiFatigue = resolveEffectiveFatigueLexicon(baseFatigue, scifiProfile);
    const workplaceFatigue = resolveEffectiveFatigueLexicon(baseFatigue, workplaceProfile);

    expect(scifiFatigue.motifClusters.some((c) => c.id === "screen_all_green")).toBe(true);
    expect(workplaceFatigue.motifClusters.some((c) => c.id === "screen_all_green")).toBe(false);
    expect(workplaceFatigue.domainKeepWords).toContain("工位");
    expect(workplaceFatigue.domainKeepWords).toContain("绩效");
    expect(scifiFatigue.domainKeepWords).toContain("算力");
    expect(scifiFatigue.domainKeepWords).not.toContain("绩效");

    // Repeated workplace nouns and "绿灯" must NOT trigger sci-fi cluster or dynamic fatigue in workplace-survival
    const prev: PreviousChapterSnippet[] = [1, 2, 3, 4, 5].map((num) => ({
      chapterNumber: num,
      title: `第${num}章`,
      content:
        "周一早晨，陈明坐在工位上写完周报，走进会议室听总监讲季度绩效考核和末位淘汰名额。下班穿过路口绿灯，他算了算下月房租和地铁通勤费，手里的破帆布包带子又磨白了一截。",
    }));
    const chapter: LoadedChapter = {
      adapter: "inkos",
      meta: {
        bookId: "基层求生",
        bookTitle: "工位之外",
        genre: "现实职场生存",
        evalProfile: "workplace-survival",
        chapterNumber: 6,
        chapterTitle: "第6章 考核日",
        sourcePath: "/tmp/0006.md",
      },
      content:
        "周五下午，陈明坐在工位上交完周报，进会议室签了季度绩效考核确认单。走出园区路口遇到绿灯，他攥着那只破帆布包算房租和工资余额。",
      storyContext: {
        previousSummaries: [],
        previousChapters: prev,
      },
    };

    const { metrics, issues } = analyzeArcFatigueForChapter({
      chapter,
      profile: workplaceProfile,
      fatigueLexicon: baseFatigue,
    });
    expect(metrics.overusedMotifs.some((m) => m.id === "screen_all_green")).toBe(false);
    expect(issues.some((i) => i.code === "motif_fatigue_screen_all_green")).toBe(false);

    const dynamicTerms = metrics.overusedMotifs
      .filter((m) => m.source === "dynamic")
      .flatMap((m) => m.matchedSamples);
    expect(dynamicTerms).not.toContain("工位");
    expect(dynamicTerms).not.toContain("绩效");
    expect(dynamicTerms).not.toContain("考核");
    expect(dynamicTerms).not.toContain("会议室");
    expect(dynamicTerms).not.toContain("周报");
  });

  it("loads evalProfile, book_rules.json forbiddenTerms, and skips retired/eliminated roles from starvation", () => {
    const root = mkdtempSync(join(tmpdir(), "eval-multigenre-test-"));
    tempDirs.push(root);
    const source = join(root, "works", "工位之外", "source");
    mkdirSync(join(source, "chapters"), { recursive: true });
    mkdirSync(join(source, "story", "state"), { recursive: true });
    mkdirSync(join(source, "story", "roles", "主要"), { recursive: true });
    mkdirSync(join(source, "story", "roles", "已淘汰"), { recursive: true });

    writeFileSync(
      join(source, "book.json"),
      JSON.stringify({
        id: "工位之外",
        title: "工位之外",
        genre: "现实职场",
        evalProfile: "workplace-survival",
        minChapterLength: 2200,
        maxChapterLength: 3400,
      }),
    );
    writeFileSync(
      join(source, "story", "book_rules.json"),
      JSON.stringify({
        version: "2",
        prohibitions: [],
        forbiddenTerms: ["某真实竞品厂"],
        enableFullCastTracking: true,
        allowedDeviations: [],
      }),
    );
    writeFileSync(join(source, "story", "roles", "主要", "陈明.md"), "# 陈明\n当前状态：在职\n主角。");
    writeFileSync(join(source, "story", "roles", "主要", "老赵.md"), "# 老赵\n当前状态：已离职（第2章被优化）\n老同事。");
    writeFileSync(join(source, "story", "roles", "主要", "林主管.md"), "# 林主管\n当前状态：在职\n直属上司。");
    writeFileSync(join(source, "story", "roles", "已淘汰", "小周.md"), "# 小周\n外包同事。");

    writeFileSync(
      join(source, "story", "state", "chapter_summaries.json"),
      JSON.stringify([
        { chapter: 1, title: "一", characters: "陈明、老赵、林主管、小周" },
        { chapter: 2, title: "二", characters: "陈明、老赵" },
        { chapter: 3, title: "三", characters: "陈明" },
        { chapter: 4, title: "四", characters: "陈明" },
        { chapter: 5, title: "五", characters: "陈明" },
        { chapter: 6, title: "六", characters: "陈明" },
        { chapter: 7, title: "七", characters: "陈明" },
      ]),
    );
    for (let i = 1; i <= 8; i += 1) {
      const padded = String(i).padStart(4, "0");
      const body =
        i === 8
          ? "陈明在飞书群里收到了某真实竞品厂的裁员消息，默默关掉手机。".repeat(3)
          : "陈明坐在窗边核对表格，窗外下着小雨。";
      writeFileSync(join(source, "chapters", `${padded}_第${i}章.md`), `# 第${i}章\n\n${body}`);
    }

    const loaded = loadInkosChapter({ inkosDir: root, bookId: "工位之外", chapterNumber: 8 });
    expect(loaded.meta.evalProfile).toBe("workplace-survival");
    expect(loaded.storyContext?.bookForbiddenTerms).toEqual(["某真实竞品厂"]);

    const retiredNames = loaded.storyContext?.roleRoster?.primary.filter((r) => r.retired).map((r) => r.name);
    expect(retiredNames).toContain("老赵");
    expect(retiredNames).not.toContain("林主管");

    const profile = loadRubricProfile(undefined, loaded.meta.genre, loaded.meta.evalProfile);
    const l1 = runL1Analysis({
      chapter: loaded,
      profile,
      lexicon: loadNoAiLexicon(),
      fatigueLexicon: loadFatigueLexicon(),
    });

    // Catches both profile-level workplace forbidden term ("飞书") and book-level term ("某真实竞品厂")
    expect(l1.rules.forbiddenHits).toEqual(expect.arrayContaining(["飞书", "某真实竞品厂"]));
    expect(l1.issues.some((i) => i.code === "forbidden_term_leak" && i.severity === "severe")).toBe(true);

    // Active absent primary role ("林主管") is flagged, while retired primary role ("老赵") is skipped
    const starvedNames = l1.arcFatigue?.starvedPrimaryRoles.map((r) => r.name) ?? [];
    expect(starvedNames).toContain("林主管");
    expect(starvedNames).not.toContain("老赵");
    expect(starvedNames).not.toContain("小周");
  });

  it("renders genre-clean L2 retention and arc prompts without cross-genre sci-fi leakage", () => {
    const workplaceProfile = loadRubricProfile("workplace-survival");
    const scifiProfile = loadRubricProfile("tomato-scifi");

    const sampleChapter: LoadedChapter = {
      adapter: "standalone",
      meta: {
        bookTitle: "工位之外",
        genre: "现实职场生存",
        chapterNumber: 3,
        chapterTitle: "第3章 交接单",
        sourcePath: "/tmp/ch3.md",
      },
      content: "周五傍晚，老赵抱着纸箱走出写字楼玻璃门。",
    };

    const wpRetention = buildRetentionPrompt(sampleChapter, workplaceProfile);
    expect(wpRetention.systemPrompt).toContain("情绪张力 / 现实共鸣与生存波峰");
    expect(wpRetention.systemPrompt).toContain("绝不因为没有“越级打脸");
    expect(wpRetention.systemPrompt).not.toContain("大白话技术转译");
    expect(wpRetention.systemPrompt).not.toContain("电费账本");

    const wpArc = buildArcAuditPrompt({
      bookTitle: "工位之外",
      genre: "现实职场生存",
      profile: workplaceProfile,
      fromChapter: 1,
      toChapter: 6,
      windowSummaries: [{ chapter: 1, title: "一", events: "试用期摸底" }],
      fatigue: {
        windowSize: 6,
        overusedMotifs: [],
        cooldownMotifs: [],
        starvedPrimaryRoles: [],
        stalledHooks: [],
        consecutiveHighTensionChapters: 2,
      },
      structuredHooks: [],
    });
    expect(wpArc.systemPrompt).not.toContain("考场翻绿");
    expect(wpArc.systemPrompt).not.toContain("开下一个箱子");
    expect(wpArc.systemPrompt).not.toContain("电费现金流");
    expect(wpArc.systemPrompt).toContain("把小人物改成一路打脸爽文");

    const scifiArc = buildArcAuditPrompt({
      bookTitle: "算力破壁",
      genre: "近未来硬核科幻",
      profile: scifiProfile,
      fromChapter: 1,
      toChapter: 6,
      windowSummaries: [{ chapter: 1, title: "一", events: "机房联调" }],
      fatigue: {
        windowSize: 6,
        overusedMotifs: [],
        cooldownMotifs: [],
        starvedPrimaryRoles: [],
        stalledHooks: [],
        consecutiveHighTensionChapters: 2,
      },
      structuredHooks: [],
    });
    expect(scifiArc.systemPrompt).toContain("考场翻绿");
    expect(scifiArc.systemPrompt).toContain("电费现金流");
  });

  it("supports discovery (daily-idea weaving) mode across adapter, logic pass, arc audit, and steering brief", () => {
    const root = mkdtempSync(join(tmpdir(), "eval-discovery-test-"));
    tempDirs.push(root);
    const source = join(root, "works", "江北测试", "source");
    mkdirSync(join(source, "chapters"), { recursive: true });
    mkdirSync(join(source, "story", "state"), { recursive: true });

    writeFileSync(
      join(source, "book.json"),
      JSON.stringify({
        id: "江北测试",
        title: "江北测试",
        genre: "现实职场生存",
        evalProfile: "workplace-survival",
        writingMode: "discovery",
      }),
    );
    writeFileSync(
      join(source, "story", "daily_ideas.md"),
      "| idea-20261228-01 | 2026-12-28 | 待串联 | 会议话术 | hook_325 | 周例会老板要求每个人自评最差同事 |",
    );
    writeFileSync(join(source, "chapters", "0001_开局.md"), "# 第1章 开局\n\n许沉在工位核对排期。");
    writeFileSync(join(source, "chapters", "0002_次日.md"), "# 第2章 次日\n\n午休时茶水间传出新风声。");

    const loaded = loadInkosChapter({ inkosDir: root, bookId: "江北测试", chapterNumber: 2 });
    expect(loaded.meta.writingMode).toBe("discovery");
    expect(loaded.storyContext?.dailyIdeas).toContain("周例会老板要求每个人自评最差同事");

    const arcCtx = loadInkosArcContext({ inkosDir: root, bookId: "江北测试", window: 2 });
    expect(arcCtx.writingMode).toBe("discovery");
    expect(arcCtx.dailyIdeas).toContain("idea-20261228-01");

    const profile = loadRubricProfile(undefined, loaded.meta.genre, loaded.meta.evalProfile);
    const logicPrompt = buildLogicPrompt(loaded, profile);
    expect(logicPrompt.systemPrompt).toContain("每日灵感串联模式（discovery）");
    expect(logicPrompt.userPrompt).toContain("创作模式：每日灵感串联");

    const arcPrompt = buildArcAuditPrompt({
      bookTitle: arcCtx.bookTitle,
      genre: arcCtx.genre,
      writingMode: arcCtx.writingMode,
      profile,
      fromChapter: 1,
      toChapter: 2,
      windowSummaries: [{ chapter: 1, title: "一", events: "排期留痕" }],
      fatigue: {
        windowSize: 2,
        overusedMotifs: [],
        cooldownMotifs: [],
        starvedPrimaryRoles: [],
        stalledHooks: [],
        consecutiveHighTensionChapters: 1,
      },
      structuredHooks: [],
      dailyIdeas: arcCtx.dailyIdeas,
    });
    expect(arcPrompt.systemPrompt).toContain("有机串联与暗线生长力");
    expect(arcPrompt.systemPrompt).not.toContain("未来 15–25 章即将爆发");
    expect(arcPrompt.userPrompt).toContain("作者每日灵感碎片池");
    expect(arcPrompt.userPrompt).toContain("周例会老板要求每个人自评最差同事");

    const brief = buildArcSteeringBrief({
      bookTitle: arcCtx.bookTitle,
      fromChapter: 1,
      toChapter: 2,
      writingMode: "discovery",
      profile,
      fatigue: {
        windowSize: 2,
        overusedMotifs: [],
        cooldownMotifs: [],
        starvedPrimaryRoles: [],
        stalledHooks: [],
        consecutiveHighTensionChapters: 1,
      },
    });
    expect(brief).toContain("每日灵感碎片");
    expect(brief).toContain("不强行把故事掰向预设结局");
  });

  it("defaults InkOS books without writingMode to discovery, honors explicit outline, and tail-reads long daily_ideas.md", () => {
    const root = mkdtempSync(join(tmpdir(), "eval-default-discovery-test-"));
    tempDirs.push(root);

    // Book without explicit writingMode -> defaults to discovery
    const defaultSrc = join(root, "works", "默认生长书", "source");
    mkdirSync(join(defaultSrc, "chapters"), { recursive: true });
    mkdirSync(join(defaultSrc, "story"), { recursive: true });
    writeFileSync(
      join(defaultSrc, "book.json"),
      JSON.stringify({ id: "默认生长书", title: "默认生长书", genre: "现实职场生存" }),
    );
    writeFileSync(join(defaultSrc, "chapters", "0001_起手.md"), "# 第1章 起手\n\n周一下午开项目例会。");
    writeFileSync(join(defaultSrc, "chapters", "0002_次日.md"), "# 第2章 次日\n\n周二早上有新通知。");

    // Long daily_ideas.md > 4500 chars with header date tag, pending row, old filler days, and newest today entry
    const oldFiller = Array.from({ length: 12 }, (_, idx) =>
      `### 2026-12-${String(idx + 1).padStart(2, "0")}\n- ${"这是一段早期过时的日常随记内容，用于验证超长文档截断时不会裁掉最新日期。".repeat(12)}`,
    ).join("\n\n");
    const longDailyIdeas = [
      "# 每日灵感创作文档（Discovery 生长模式）",
      "",
      "> 创作模式：`discovery`（园丁 / 每日灵感串联）",
      "> 最后更新：`2026-12-29 10:30` <!-- DAILY_IDEAS_UPDATED: 2026-12-29 10:30 -->",
      "",
      "## 一、快速灵感池（短句速记与串联状态）",
      "",
      "| idea_id | 记录日期 | 状态 | 标签 | 建议关联线头 | 灵感碎片内容 |",
      "| --- | --- | --- | --- | --- | --- |",
      "| idea-20261201-01 | 2026-12-01 | 已串联（第1章） | 旧条目 | - | 已用过的旧片段 |",
      "| idea-20261229-01 | 2026-12-29 | 待串联 | 关键冲突 | hook_a | 最新待串联的核心冲突点 |",
      "",
      "<!-- DAILY_IDEAS_JOURNAL_START -->",
      "## 二、每日灵感创作区（按日期持续更新）",
      "",
      oldFiller,
      "",
      "### 2026-12-29",
      "- 今天最新拍板：把午休茶水间对话直接接到周五绩效复核单上。",
      "",
    ].join("\n");
    const dailyIdeasFile = join(defaultSrc, "story", "daily_ideas.md");
    writeFileSync(dailyIdeasFile, longDailyIdeas);
    expect(longDailyIdeas.length).toBeGreaterThan(4500);

    const tailed = readDailyIdeasTail(dailyIdeasFile, 2200)!;
    expect(tailed).toContain("最后更新：`2026-12-29 10:30`");
    expect(tailed).toContain("最新待串联的核心冲突点");
    expect(tailed).not.toContain("已用过的旧片段");
    expect(tailed).toContain("### 2026-12-29");
    expect(tailed).toContain("把午休茶水间对话直接接到周五绩效复核单上");

    const ch = loadInkosChapter({ inkosDir: root, bookId: "默认生长书", chapterNumber: 2 });
    expect(ch.meta.writingMode).toBe("discovery");
    expect(ch.storyContext?.dailyIdeas).toContain("最后更新：`2026-12-29 10:30`");
    expect(ch.storyContext?.dailyIdeas).toContain("把午休茶水间对话直接接到周五绩效复核单上");

    const arc = loadInkosArcContext({ inkosDir: root, bookId: "默认生长书", window: 2 });
    expect(arc.writingMode).toBe("discovery");
    expect(arc.dailyIdeas).toContain("最新待串联的核心冲突点");

    // Explicit writingMode: "outline" is preserved
    const outlineSrc = join(root, "works", "显式大纲书", "source");
    mkdirSync(join(outlineSrc, "chapters"), { recursive: true });
    writeFileSync(
      join(outlineSrc, "book.json"),
      JSON.stringify({ id: "显式大纲书", title: "显式大纲书", genre: "历史架空", writingMode: "outline" }),
    );
    writeFileSync(join(outlineSrc, "chapters", "0001_开篇.md"), "# 第1章 开篇\n\n开篇大戏。");
    const outlineCh = loadInkosChapter({ inkosDir: root, bookId: "显式大纲书", chapterNumber: 1 });
    expect(outlineCh.meta.writingMode).toBe("outline");
  });
});
