import { describe, expect, it } from "vitest";
import { runL1Analysis } from "../src/analyzers/index.js";
import { loadNoAiLexicon, loadRubricProfile } from "../src/config/loader.js";
import type { LoadedChapter } from "../src/types.js";

const profile = loadRubricProfile("tomato-scifi");
const lexicon = loadNoAiLexicon();

function makeChapter(content: string, previousContents: string[] = []): LoadedChapter {
  return {
    adapter: "standalone",
    meta: {
      bookTitle: "测试书",
      genre: "近未来科幻",
      chapterNumber: 2,
      chapterTitle: "测试章",
      sourcePath: "/tmp/test.md",
      wordCountMin: 200,
      wordCountTarget: 500,
      wordCountMax: 1500,
    },
    content,
    storyContext:
      previousContents.length > 0
        ? {
            previousSummaries: [],
            previousChapters: previousContents.map((c, idx) => ({
              chapterNumber: idx + 1,
              title: `前${idx + 1}章`,
              content: c,
            })),
          }
        : undefined,
  };
}

describe("L1 deterministic analyzers", () => {
  it("flags AI cliches, ending preaching, forbidden terms, and placeholders", () => {
    const slopText = [
      "空气仿佛凝固了，瞳孔骤然一缩，嘴角勾起一抹不易察觉的弧度。",
      "他感到一阵愤怒，内心充满了恐惧，深吸了一口气，缓缓吐出一口浊气。",
      "“根据协议条款，我们必须执行流程，换句话说，这意味着我们要总结一下核心在于。”他淡淡地说道，指节发白，喉结滚动。",
      "不是因为怕输，而是因为赢不了。与其说这是交易，不如说这是陷阱。不仅如此，更让人震惊。",
      "OpenAI 和 DeepSeek 的消息传了过来，具体细节 [待补充]。",
      "这或许就是时代吧，命运的齿轮开始转动，一切才刚刚开始！",
    ].join("\n\n");

    const report = runL1Analysis({ chapter: makeChapter(slopText), profile, lexicon });

    expect(report.noai.totalScore).toBeGreaterThan(45);
    expect(report.rules.forbiddenHits).toContain("OpenAI");
    expect(report.rules.forbiddenHits).toContain("DeepSeek");
    expect(report.rules.placeholderHits).toContain("[待补充]");
    expect(report.issues.some((i) => i.code === "ending_preach")).toBe(true);
    expect(report.score).toBeLessThan(5);
  });

  it("gives clean natural prose a high L1 score and low AI score", () => {
    const cleanText = [
      "“断电还剩四分钟。”老周把扳手拍在铁桌上，震得茶缸盖跳了一下。",
      "林川没抬头，手里的示波器线刚焊上第三根针脚。屏幕绿线抖了两下，跳出一行刺眼的报错码——比昨天多了整整十七毫秒的延迟。",
      "“谁动过二号机柜？”他问。",
      "“除了夜班巡检，还能有谁？哎，你别光盯着表盘看啊，楼下保安已经来催第二趟了！”老周压低声音，朝玻璃门外抬了抬下巴。",
      "门外站着两个穿深灰工装的陌生人，手里攥着盖了红章的封条，正往配电室门口走。",
      "林川拔掉主控板卡塞进夹克内袋，顺手拉下测试台总闸：“老周，把备用柴油机合上，今晚这门谁也别想封。”",
      "走廊里的脚步声停在了门锁外半步，钥匙插进锁孔的声音清脆得扎耳朵。",
    ].join("\n\n");

    const report = runL1Analysis({ chapter: makeChapter(cleanText), profile, lexicon });

    expect(report.noai.totalScore).toBeLessThan(20);
    expect(report.noai.level).toBe("清爽");
    expect(report.rules.forbiddenHits).toHaveLength(0);
    expect(report.rules.placeholderHits).toHaveLength(0);
    expect(report.rules.truncatedEnding).toBe(false);
    expect(report.readability.openingHasSignal).toBe(true);
    expect(report.readability.endingLooksClosed).toBe(false);
    expect(report.score).toBeGreaterThanOrEqual(8.5);
  });

  it("detects cross-chapter 8-gram repetition", () => {
    const repeatedBlock =
      "凌晨三点四十分机房电表跳上红色警戒线，所有散热风扇同时发出尖锐的呼啸声，林川立刻拔掉外网光纤接口并锁死主控机柜。";
    const prev = `${repeatedBlock}\n\n他回到工位核对昨日账目。`;
    const curr = `${repeatedBlock}\n\n今天又重新演了一遍相同的场面，林川觉得很奇怪。`;

    const report = runL1Analysis({ chapter: makeChapter(curr, [prev]), profile, lexicon });
    expect(report.repetition.crossRepeatRatio).toBeGreaterThan(0.2);
    expect(report.issues.some((i) => i.code === "cross_chapter_repetition")).toBe(true);
  });

  it("detects truncated endings without terminal punctuation", () => {
    const truncated = "“别动！”门外的声音刚落，陈屿猛地回头，只看见一道黑影从楼梯拐角扑了过来，手里举着";
    const report = runL1Analysis({ chapter: makeChapter(truncated), profile, lexicon });
    expect(report.rules.truncatedEnding).toBe(true);
    expect(report.issues.some((i) => i.code === "truncated_ending")).toBe(true);
  });

  it("detects modern 2026 LLM broadcast slop (list numbering, timestamp spam, template similes, formal doc titles in dialogue)", () => {
    const modernSlop = [
      "上午9:05，他走进机房，目光像游标卡尺般冷。上午9:12，气氛像冰块般凝重。上午9:25，他的话如手术刀般锋利。上午9:38，屏幕跳动。上午9:52，电话响起。",
      "“第一，把精确到分角的电费公开，第二，立刻限流海外代理，第三，刚刚收到了加急《终端AI工具与热仿真合规核查暂行管理办法》。”",
      "第一封来自新加坡机房，要求立即清退。第二封来自欧洲合作社，说审批还要十八天。",
    ].join("\n\n");

    const report = runL1Analysis({ chapter: makeChapter(modernSlop), profile, lexicon });
    expect(report.noai.dimensions.modernBroadcast).toBeDefined();
    expect(report.noai.dimensions.modernBroadcast!.score).toBeGreaterThanOrEqual(75);
    expect(report.noai.totalScore).toBeGreaterThan(8);
    expect(report.issues.some((i) => i.code === "modern_broadcast_slop")).toBe(true);
  });

  it("flags Fanqie platform safety violations (external links, unsegmented walls, high-risk ambiguity phrases)", () => {
    const risky = [
      "老陆把接口用力插死，眉头皱成一团：“哪怕漏掉百分之一的暗病，今天全得完蛋。”",
      "右侧功耗曲线像受惊的蛇一样猛地抬头，笔直捅向那条红得发紫的上限。",
      "更多资料请访问 https://example.com/promo 或加微信 abc123 领取。",
    ].join("\n\n");

    const report = runL1Analysis({ chapter: makeChapter(risky), profile, lexicon });
    expect(report.rules.externalLinkHits?.length).toBeGreaterThanOrEqual(2);
    expect(report.rules.platformSafetyHits).toEqual(expect.arrayContaining(["插死", "暗病"]));
    expect(report.issues.some((i) => i.code === "external_link_or_ad" && i.severity === "severe")).toBe(true);
    expect(report.issues.some((i) => i.code === "platform_safety_risk_phrase" && i.severity === "medium")).toBe(true);

    const wall = "陈屿核对完测试板卡的供电读数后立刻换上新批次芯片继续压测。".repeat(35);
    const wallReport = runL1Analysis({ chapter: makeChapter(wall), profile, lexicon });
    expect(wallReport.rules.unsegmentedContent).toBe(true);
    expect(wallReport.issues.some((i) => i.code === "unsegmented_content" && i.severity === "severe")).toBe(true);
  });
});
