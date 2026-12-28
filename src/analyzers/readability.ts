import type { ChapterMeta, L1Issue, ReadabilityMetrics, RubricProfile } from "../types.js";
import { countZhChars, extractDialogues, mean, round2, splitParagraphs, splitSentences, stdDev } from "./text-utils.js";

const OPENING_CONFLICT_OR_HOOK_RE =
  /杀|死|血|炸|冲|逃|追|断|封|砸|响|警报|电话|门被|不对|异常|秘密|真相|怎么可能|难道|谁|停|滚|别动|账本|账单|电表|红线|红字|发难|刺|审|拍案|拍在|推开|递过|攥着|亮起|熄灭|烧废|样片|万|千|块|元|[0-9０-９]|[？！?!“「]/;

const CLOSED_ENDING_RE =
  /(一切终于结束了|一夜无话|相视一笑|各自散去|沉沉睡去|天色渐晚，众人散去|未来还很长|这或许就是.*吧)[。.]?$/;

export function analyzeReadability(
  content: string,
  profile: RubricProfile,
  meta?: ChapterMeta,
): { metrics: ReadabilityMetrics; issues: L1Issue[] } {
  const issues: L1Issue[] = [];
  const paragraphs = splitParagraphs(content);
  const sentences = splitSentences(content);
  const dialogues = extractDialogues(content);

  const zhCharCount = countZhChars(content);
  const nonWhitespaceChars = content.replace(/\s+/g, "").length;
  const paraLengths = paragraphs.map((p) => countZhChars(p));
  const sentLengths = sentences.map((s) => countZhChars(s));

  const maxAllowedPara = profile.readability.maxParagraphChars;
  const longParagraphs = paragraphs.filter((p) => countZhChars(p) > maxAllowedPara);
  const longParagraphRatio = paragraphs.length > 0 ? longParagraphs.length / paragraphs.length : 0;

  const dialogueCharCount = dialogues.reduce((acc, d) => acc + countZhChars(d), 0);
  const dialogueRatio = zhCharCount > 0 ? dialogueCharCount / zhCharCount : 0;

  const firstTwo = paragraphs.slice(0, 2).join("\n");
  const openingHasSignal = OPENING_CONFLICT_OR_HOOK_RE.test(firstTwo);

  const lastPara = paragraphs[paragraphs.length - 1] ?? "";
  const endingLooksClosed = CLOSED_ENDING_RE.test(lastPara);

  const metrics: ReadabilityMetrics = {
    zhCharCount,
    nonWhitespaceChars,
    paragraphCount: paragraphs.length,
    sentenceCount: sentences.length,
    avgParagraphChars: round2(mean(paraLengths)),
    maxParagraphChars: paraLengths.length > 0 ? Math.max(...paraLengths) : 0,
    longParagraphCount: longParagraphs.length,
    longParagraphRatio: round2(longParagraphRatio),
    paragraphLengthStdDev: round2(stdDev(paraLengths)),
    avgSentenceChars: round2(mean(sentLengths)),
    sentenceLengthStdDev: round2(stdDev(sentLengths)),
    dialogueCharCount,
    dialogueRatio: round2(dialogueRatio),
    openingHasSignal,
    endingLooksClosed,
  };

  const minWords = meta?.wordCountMin ?? profile.wordCount.min;
  const maxWords = meta?.wordCountMax ?? profile.wordCount.max;

  if (zhCharCount < minWords * 0.75) {
    issues.push({
      code: "word_count_too_short",
      category: "readability",
      severity: "severe",
      message: `正文字数严重不足（${zhCharCount} 字，低于下限 ${minWords} 字）`,
      suggestion: "检查是否出现半章截断或场景拍数不足，补足核心冲突与推进。",
    });
  } else if (zhCharCount < minWords) {
    issues.push({
      code: "word_count_below_min",
      category: "readability",
      severity: "mild",
      message: `正文字数略低于下限（${zhCharCount} 字，目标范围 ${minWords}–${maxWords} 字）`,
      suggestion: "可适当补充冲突细节或角色反应，避免剧情过于仓促。",
    });
  } else if (zhCharCount > maxWords * 1.35) {
    issues.push({
      code: "word_count_severely_over",
      category: "readability",
      severity: "medium",
      message: `单章严重超长（${zhCharCount} 字，上限 ${maxWords} 字），手机端追读易疲劳`,
      suggestion: "检查是否有冗余铺陈或可拆章切点，压缩注水段落或拆分为两章。",
    });
  } else if (zhCharCount > maxWords) {
    issues.push({
      code: "word_count_above_max",
      category: "readability",
      severity: "mild",
      message: `单章略超目标上限（${zhCharCount} 字，上限 ${maxWords} 字）`,
      suggestion: "精简次要解释段，保持网文轻快阅读节奏。",
    });
  }

  if (longParagraphRatio > profile.readability.maxLongParagraphRatio || metrics.maxParagraphChars > maxAllowedPara * 1.6) {
    const worst = longParagraphs.sort((a, b) => countZhChars(b) - countZhChars(a))[0];
    issues.push({
      code: "paragraph_wall",
      category: "readability",
      severity: metrics.maxParagraphChars > maxAllowedPara * 1.9 ? "medium" : "mild",
      message: `存在手机端“段落墙”风险：${longParagraphs.length} 段超过 ${maxAllowedPara} 字（最长 ${metrics.maxParagraphChars} 字）`,
      quote: worst ? `${worst.slice(0, 70)}...` : undefined,
      suggestion: "按动作节拍与视线切换拆短段落，减少移动端压迫感。",
    });
  }

  if (dialogueRatio < profile.readability.minDialogueRatio && zhCharCount >= 1200) {
    issues.push({
      code: "low_dialogue_ratio",
      category: "readability",
      severity: "mild",
      message: `人物对话占比偏低（${round2(dialogueRatio * 100)}%），叙述可能偏干或偏说明文`,
      suggestion: "把部分旁白交代转成角色交锋或口语互动，增强临场感。",
    });
  }

  if (!openingHasSignal && paragraphs.length >= 2 && countZhChars(firstTwo) >= 180) {
    issues.push({
      code: "weak_opening_signal",
      category: "readability",
      severity: "mild",
      message: "前两段较长且未检测到明显冲突、动作、对话或具体筹码信号，开篇可能偏慢热",
      quote: firstTwo.slice(0, 80),
      suggestion: "将具体异常、利益博弈或强情绪动作前置到前 200 字。",
    });
  }

  if (endingLooksClosed) {
    issues.push({
      code: "closed_ending_pattern",
      category: "readability",
      severity: "medium",
      message: "章末命中“安全闭合/散场”模板，可能削弱读者点下一章的动力",
      quote: lastPara.slice(0, 80),
      suggestion: "删去安稳收束，改在危机骤现、关键信息将揭未揭或抉择前断章。",
    });
  }

  return { metrics, issues };
}
