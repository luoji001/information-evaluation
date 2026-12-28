import { describe, expect, it } from "vitest";
import { analyzeArcFatigueForChapter } from "../src/analyzers/arc-fatigue.js";
import { runL1Analysis } from "../src/analyzers/index.js";
import { loadFatigueLexicon, loadNoAiLexicon, loadRubricProfile } from "../src/config/loader.js";
import { buildArcSteeringBrief } from "../src/pipeline/evaluate-arc.js";
import type { LoadedChapter, PreviousChapterSnippet } from "../src/types.js";

const profile = loadRubricProfile("tomato-scifi");
const noaiLexicon = loadNoAiLexicon();
const fatigueLexicon = loadFatigueLexicon();

function makePreviousChapters(): PreviousChapterSnippet[] {
  const baseBody =
    "陈屿双手插兜走进三号楼屏蔽门，郑副总端着保温杯冷笑，桌上摆着凉盒饭和银色金属箱。跑完之后屏幕通透翠绿全绿通过，热敏纸吐出来，钱工核对说一字未改，电费和算力成本全压在红线内，星火-M5稳稳过关。";
  return [8, 9, 10, 11, 12].map((num) => ({
    chapterNumber: num,
    title: `第${num}章`,
    content: `${baseBody} 屏蔽门外倒计时跳动，熬夜通宵后热敏纸又吐出一张，金属箱扣锁咔哒一声，屏幕上芯片仿真再次全绿。`,
  }));
}

describe("L1 cross-chapter arc fatigue analyzer", () => {
  it("detects saturated motif clusters, dynamic concrete motifs, and role/hook starvation without penalizing L1 for starvation", () => {
    const prev = makePreviousChapters();
    const currentBody =
      "上午九点，陈屿双手插兜走进三号楼屏蔽门，拎着金属箱。郑副总抱着保温杯冷笑两声，桌角还放着凉盒饭。经过熬夜倒计时攻关，屏幕再次翻绿全绿通过，热敏纸滋滋吐出，钱工报数校验码一字未改，芯片算力电费不到一百块，星火-M5赢下这轮。";

    const chapter: LoadedChapter = {
      adapter: "inkos",
      meta: {
        bookId: "高墙与蜂群",
        bookTitle: "算力破壁：从十分之一成本开始",
        genre: "近未来硬核科幻",
        chapterNumber: 13,
        chapterTitle: "第13章 测试",
        sourcePath: "/tmp/0013.md",
      },
      content: currentBody,
      storyContext: {
        previousSummaries: [],
        allChapterSummaries: [
          { chapter: 2, title: "二", characters: "林知夏、伊莱亚斯·万斯" },
          { chapter: 3, title: "三", characters: "伊莱亚斯·万斯、陈屿" },
          { chapter: 8, title: "八", characters: "陈屿、林知夏" },
          { chapter: 12, title: "十二", characters: "陈屿、周明远" },
        ],
        structuredHooks: [
          {
            hookId: "hook_oracle6_self_concealment_vance_turn",
            startChapter: 0,
            type: "终局失控与对手弧光",
            status: "progressing",
            lastAdvancedChapter: 3,
          },
          {
            hookId: "hook_18m_obfuscated_proof",
            startChapter: 0,
            type: "主线核心伏笔",
            status: "progressing",
            lastAdvancedChapter: 8,
          },
          {
            hookId: "hook_already_done",
            startChapter: 3,
            type: "短期",
            status: "resolved",
            lastAdvancedChapter: 4,
          },
        ],
        roleRoster: {
          primary: [
            { name: "陈屿", tier: "primary", aliases: ["陈屿"] },
            { name: "伊莱亚斯·万斯", tier: "primary", aliases: ["伊莱亚斯·万斯", "伊莱亚斯", "万斯"] },
            { name: "林知夏", tier: "primary", aliases: ["林知夏"] },
          ],
          secondary: [],
        },
        bookRules: "核心模型「星火-M5」，对手「穹顶实验室」。",
        previousChapters: prev,
      },
    };

    const { metrics, issues } = analyzeArcFatigueForChapter({
      chapter,
      profile,
      fatigueLexicon,
    });

    // Cluster fatigue hits
    const clusterIds = metrics.overusedMotifs.filter((m) => m.source === "cluster").map((m) => m.id);
    expect(clusterIds).toContain("cold_food_thermos");
    expect(clusterIds).toContain("screen_all_green");
    expect(clusterIds).toContain("mocking_laugh");
    expect(clusterIds).toContain("stoic_protagonist_ticks");

    // Dynamic concrete motifs catch repeating props/locations but exclude proper nouns & domain keep words
    const dynamicTerms = metrics.overusedMotifs
      .filter((m) => m.source === "dynamic")
      .flatMap((m) => m.matchedSamples);
    expect(dynamicTerms.some((t) => t.includes("屏蔽门") || t.includes("热敏") || t.includes("金属箱"))).toBe(true);
    expect(dynamicTerms).not.toContain("陈屿");
    expect(dynamicTerms).not.toContain("星火");
    expect(dynamicTerms).not.toContain("电费");
    expect(dynamicTerms).not.toContain("算力");

    // Starved roles & stalled hooks accurately computed
    expect(metrics.starvedPrimaryRoles.map((r) => r.name)).toContain("伊莱亚斯·万斯");
    expect(metrics.starvedPrimaryRoles.find((r) => r.name === "伊莱亚斯·万斯")?.chaptersSinceLastSeen).toBe(10);
    expect(metrics.starvedPrimaryRoles.map((r) => r.name)).toContain("林知夏");
    expect(metrics.starvedPrimaryRoles.find((r) => r.name === "林知夏")?.chaptersSinceLastSeen).toBe(5);
    expect(metrics.starvedPrimaryRoles.map((r) => r.name)).not.toContain("陈屿");

    expect(metrics.stalledHooks.map((h) => h.hookId)).toContain("hook_oracle6_self_concealment_vance_turn");
    expect(metrics.stalledHooks.map((h) => h.hookId)).toContain("hook_18m_obfuscated_proof");
    expect(metrics.stalledHooks.map((h) => h.hookId)).not.toContain("hook_already_done");

    // Starvation never produces single-chapter L1 penalty issues
    expect(issues.every((i) => i.code.startsWith("motif_fatigue_"))).toBe(true);

    // L1 fatigue penalty is capped so a strong chapter is not crushed
    const cleanChapter: LoadedChapter = {
      ...chapter,
      content: "今天阳光很好，陈屿在浦东江边散步，和客户聊完合作条款后点了两盘热菜，大家笑得很轻松。".repeat(30),
    };
    const l1Clean = runL1Analysis({ chapter: cleanChapter, profile, lexicon: noaiLexicon, fatigueLexicon });
    expect(l1Clean.arcFatigue?.starvedPrimaryRoles.length).toBe(2);
    expect(l1Clean.issues.filter((i) => i.category === "fatigue").length).toBe(0);
  });

  it("handles standalone chapters with zero history cleanly without errors or false positives", () => {
    const standalone: LoadedChapter = {
      adapter: "standalone",
      meta: {
        chapterTitle: "独立测试章",
        sourcePath: "/tmp/standalone.md",
      },
      content: "陈屿端着保温杯冷笑，盯着屏幕全绿。".repeat(40),
    };

    const { metrics, issues } = analyzeArcFatigueForChapter({
      chapter: standalone,
      profile,
      fatigueLexicon,
    });
    expect(metrics.windowSize).toBe(1);
    expect(metrics.overusedMotifs.length).toBe(0);
    expect(issues.length).toBe(0);
  });

  it("builds a compact pre-write steering brief under 1050 chars preserving strengths and cooldowns", () => {
    const brief = buildArcSteeringBrief({
      bookTitle: "算力破壁：从十分之一成本开始",
      fromChapter: 8,
      toChapter: 13,
      profile,
      fatigue: {
        windowSize: 6,
        overusedMotifs: [],
        cooldownMotifs: ["保温杯/凉盒饭", "屏幕全绿", "热敏纸"],
        starvedPrimaryRoles: [
          { name: "伊莱亚斯·万斯", tier: "primary", lastSeenChapter: 3, chaptersSinceLastSeen: 10 },
        ],
        stalledHooks: [
          {
            hookId: "hook_18m_obfuscated_proof",
            type: "主线核心伏笔",
            status: "progressing",
            lastAdvancedChapter: 8,
            chaptersStalled: 5,
          },
        ],
        consecutiveHighTensionChapters: 6,
      },
    });
    expect(brief).toContain("必须保持的亮点");
    expect(brief).toContain("冷却禁用清单");
    expect(brief).toContain("伊莱亚斯·万斯");
    expect(brief).toContain("hook_18m_obfuscated_proof");
    expect(brief).toContain("下 1–3 章强制变奏与规划指令");
    expect(brief.length).toBeLessThanOrEqual(2620);
  });

  it("never flags summary character names, geographic names, or digit-glued fragments as dynamic cooldown motifs", () => {
    const repeatedChapters: PreviousChapterSnippet[] = [11, 12, 13, 14, 15, 16].map((num) => ({
      chapterNumber: num,
      title: `第${num}章`,
      content:
        "周明远和许嘉宁连夜盯着27家欧美付费客户的独立机房，发往旧金山的加密邮件不断弹出，桌上反复摆着银色铅封金属箱。",
    }));

    const { metrics } = analyzeArcFatigueForChapter({
      chapter: {
        adapter: "inkos",
        meta: {
          bookId: "高墙与蜂群",
          bookTitle: "算力破壁",
          genre: "近未来硬核科幻",
          chapterNumber: 17,
          chapterTitle: "第17章",
          sourcePath: "/tmp/0017.md",
        },
        content:
          "周明远和许嘉宁又连夜核对27家欧美付费客户的独立机房，旧金山加密邮件响个不停，桌角依然放着银色铅封金属箱。",
        storyContext: {
          previousSummaries: [],
          allChapterSummaries: [
            { chapter: 11, title: "十一", characters: "陈屿、周明远、许嘉宁（出场）" },
            { chapter: 12, title: "十二", characters: "陈屿、周明远、许嘉宁" },
          ],
          previousChapters: repeatedChapters,
        },
      },
      profile,
      fatigueLexicon,
    });

    const dynamicTerms = metrics.overusedMotifs
      .filter((m) => m.source === "dynamic")
      .flatMap((m) => m.matchedSamples);
    expect(dynamicTerms).not.toContain("周明远");
    expect(dynamicTerms).not.toContain("许嘉宁");
    expect(dynamicTerms).not.toContain("家欧美");
    expect(dynamicTerms).not.toContain("旧金山");
    expect(dynamicTerms).not.toContain("付费客户");
    expect(dynamicTerms).not.toContain("独立机房");
    expect(dynamicTerms.some((t) => t.includes("金属箱") || t.includes("铅封"))).toBe(true);
  });
});
