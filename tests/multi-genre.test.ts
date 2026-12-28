import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadInkosChapter } from "../src/adapters/inkos.js";
import { analyzeArcFatigueForChapter } from "../src/analyzers/arc-fatigue.js";
import { runL1Analysis } from "../src/analyzers/index.js";
import {
  loadFatigueLexicon,
  loadNoAiLexicon,
  loadRubricProfile,
  resolveEffectiveFatigueLexicon,
} from "../src/config/loader.js";
import { buildArcAuditPrompt, buildRetentionPrompt } from "../src/judges/prompts.js";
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
});
