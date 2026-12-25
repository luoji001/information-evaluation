import type { L1Issue, NoAiDimensionScore, NoAiLexicon, NoAiMetrics } from "../types.js";
import {
  clamp,
  countZhChars,
  extractDialogues,
  mean,
  round2,
  splitParagraphs,
  splitSentences,
  stdDev,
  stripPunctuationAndSpace,
} from "./text-utils.js";

const WEIGHTS = {
  cliche: 0.16,
  stock: 0.11,
  emotion: 0.11,
  template: 0.15,
  structure: 0.13,
  dilution: 0.10,
  formula: 0.08,
  defaultword: 0.07,
  dialogueMechanical: 0.09,
} as const;

function countPhraseHits(text: string, phrases: readonly string[]): { total: number; hits: string[] } {
  let total = 0;
  const hits: string[] = [];
  for (const phrase of phrases) {
    if (!phrase) continue;
    let idx = text.indexOf(phrase);
    let count = 0;
    while (idx >= 0) {
      count += 1;
      idx = text.indexOf(phrase, idx + phrase.length);
    }
    if (count > 0) {
      total += count;
      hits.push(count > 1 ? `${phrase}×${count}` : phrase);
    }
  }
  return { total, hits };
}

function countRegexHits(text: string, patterns: readonly string[]): { total: number; hits: string[] } {
  let total = 0;
  const hits: string[] = [];
  for (const rawPattern of patterns) {
    try {
      const re = new RegExp(rawPattern, "g");
      const matched = text.match(re);
      if (matched && matched.length > 0) {
        total += matched.length;
        hits.push(matched[0]!.slice(0, 36));
      }
    } catch {
      // Ignore malformed pattern
    }
  }
  return { total, hits };
}

function classifyNoAiLevel(score: number): NoAiMetrics["level"] {
  if (score < 20) return "清爽";
  if (score < 40) return "轻微";
  if (score < 60) return "明显";
  return "严重";
}

export function analyzeNoAi(content: string, lexicon: NoAiLexicon): { metrics: NoAiMetrics; issues: L1Issue[] } {
  const issues: L1Issue[] = [];
  const chars = Math.max(1, countZhChars(content));
  const kilo = chars / 1000;
  const paragraphs = splitParagraphs(content);
  const sentences = splitSentences(content);
  const dialogues = extractDialogues(content);

  // 1. Cliche phrases
  const clicheRes = countPhraseHits(content, lexicon.cliches);
  const clichePerK = clicheRes.total / kilo;
  const clicheScore = round2(clamp(clichePerK * 24, 0, 100));
  const cliche: NoAiDimensionScore = {
    score: clicheScore,
    hits: clicheRes.hits.slice(0, 10),
    detail: `命中 ${clicheRes.total} 次（${round2(clichePerK)} 次/千字）`,
  };

  // 2. Stock words density
  const stockRes = countPhraseHits(content, lexicon.stockWords);
  const stockPerK = stockRes.total / kilo;
  // Normal prose can have ~2-3/k; flag strongly above 5/k
  const stockScore = round2(clamp(Math.max(0, stockPerK - 2.2) * 14, 0, 100));
  const stock: NoAiDimensionScore = {
    score: stockScore,
    hits: stockRes.hits.slice(0, 10),
    detail: `库存词 ${stockRes.total} 次（${round2(stockPerK)} 次/千字）`,
  };

  // 3. Emotion telling instead of showing
  const emotionRes = countPhraseHits(content, lexicon.emotionTelling);
  const emotionPerK = emotionRes.total / kilo;
  const emotionScore = round2(clamp(emotionPerK * 30, 0, 100));
  const emotion: NoAiDimensionScore = {
    score: emotionScore,
    hits: emotionRes.hits.slice(0, 8),
    detail: `情绪直写 ${emotionRes.total} 次（${round2(emotionPerK)} 次/千字）`,
  };

  // 4. Template syntax + em-dash / ellipsis overuse + ending preaching
  const tplRes = countRegexHits(content, lexicon.templatePatterns);
  const preachRes = countRegexHits(content, lexicon.endingPreachPatterns);
  const emDashCount = (content.match(/——/g) ?? []).length;
  const ellipsisCount = (content.match(/……|\.\.\./g) ?? []).length;
  const emDashPenalty = Math.max(0, emDashCount / kilo - 3.5) * 8;
  const ellipsisPenalty = Math.max(0, ellipsisCount / kilo - 2.5) * 9;
  const templateScore = round2(
    clamp((tplRes.total / kilo) * 18 + preachRes.total * 24 + emDashPenalty + ellipsisPenalty, 0, 100),
  );
  const template: NoAiDimensionScore = {
    score: templateScore,
    hits: [...preachRes.hits, ...tplRes.hits].slice(0, 8),
    detail: `套式 ${tplRes.total} 次、升华腔 ${preachRes.total} 次、破折号 ${emDashCount}、省略号 ${ellipsisCount}`,
  };

  // 5. Structural monotony (low variance in paragraph & sentence lengths)
  const paraLens = paragraphs.map((p) => countZhChars(p));
  const sentLens = sentences.map((s) => countZhChars(s));
  const paraCV = mean(paraLens) > 0 ? stdDev(paraLens) / mean(paraLens) : 0;
  const sentCV = mean(sentLens) > 0 ? stdDev(sentLens) / mean(sentLens) : 0;
  // Natural Chinese fiction typically has CV >= 0.45 for both sentences and paragraphs
  const paraMono = clamp((0.45 - paraCV) * 140, 0, 55);
  const sentMono = clamp((0.42 - sentCV) * 140, 0, 45);
  const structureScore = paragraphs.length >= 6 ? round2(clamp(paraMono + sentMono, 0, 100)) : 0;
  const structure: NoAiDimensionScore = {
    score: structureScore,
    hits: [],
    detail: `段长变异系数 ${round2(paraCV)}，句长变异系数 ${round2(sentCV)}`,
  };

  // 6. Dilution ("的" density + repeated bigrams)
  const deCount = (content.match(/的/g) ?? []).length;
  const dePerK = deCount / kilo;
  const clean = stripPunctuationAndSpace(content);
  const bigramCounts = new Map<string, number>();
  let totalBigrams = 0;
  for (let i = 0; i < clean.length - 1; i += 1) {
    const bg = clean.slice(i, i + 2);
    bigramCounts.set(bg, (bigramCounts.get(bg) ?? 0) + 1);
    totalBigrams += 1;
  }
  const uniqueBigrams = bigramCounts.size;
  const repeatBigramRatio = totalBigrams > 0 ? 1 - uniqueBigrams / totalBigrams : 0;
  const dePenalty = Math.max(0, dePerK - 48) * 2.2;
  const repeatPenalty = Math.max(0, repeatBigramRatio - 0.56) * 200;
  const dilutionScore = round2(clamp(dePenalty + repeatPenalty, 0, 100));
  const dilution: NoAiDimensionScore = {
    score: dilutionScore,
    hits: [],
    detail: `「的」密度 ${round2(dePerK)}/千字，双字重复率 ${round2(repeatBigramRatio * 100)}%`,
  };

  // 7. Formulaic ending (short declarative + exclamation or preach)
  const lastTwoParas = paragraphs.slice(-2);
  const lastPara = lastTwoParas[lastTwoParas.length - 1] ?? "";
  const formulaHits: string[] = [];
  let formulaRaw = 0;
  if (lastPara.length > 0 && lastPara.length <= 28 && /[！!]$/.test(lastPara)) {
    formulaRaw += 35;
    formulaHits.push(lastPara);
  }
  const endingPreach = countRegexHits(lastTwoParas.join("\n"), lexicon.endingPreachPatterns);
  if (endingPreach.total > 0) {
    formulaRaw += 55;
    formulaHits.push(...endingPreach.hits);
  }
  const formula: NoAiDimensionScore = {
    score: round2(clamp(formulaRaw, 0, 100)),
    hits: formulaHits.slice(0, 4),
    detail: formulaHits.length > 0 ? `章末命中套路收尾 ${formulaHits.length} 处` : "章末未命中套路收尾",
  };

  // 8. Default AI action words density
  const defaultWordRes = countPhraseHits(content, lexicon.defaultActionWords);
  const defaultWordPerK = defaultWordRes.total / kilo;
  const defaultwordScore = round2(clamp(Math.max(0, defaultWordPerK - 0.8) * 24, 0, 100));
  const defaultword: NoAiDimensionScore = {
    score: defaultwordScore,
    hits: defaultWordRes.hits.slice(0, 8),
    detail: `AI 默认微动作 ${defaultWordRes.total} 次（${round2(defaultWordPerK)} 次/千字）`,
  };

  // 9. Dialogue mechanicalness (low modal particle density + manual/explanation style)
  const dialogueText = dialogues.join("\n");
  const dialogueChars = countZhChars(dialogueText);
  let dialogueMechScore = 0;
  const dialogueMechHits: string[] = [];
  let dialogueDetail = "对话量较少，跳过机械度判定";
  if (dialogueChars >= 220 && dialogues.length >= 4) {
    const particleRes = countPhraseHits(dialogueText, lexicon.dialogueModalParticles);
    const manualRes = countRegexHits(dialogueText, lexicon.dialogueManualPatterns);
    const particlePer500 = particleRes.total / (dialogueChars / 500);
    const lowParticlePenalty = clamp((2.5 - particlePer500) * 18, 0, 45);
    const manualPenalty = clamp(manualRes.total * 24, 0, 65);
    // Only score high when explanation/manual style appears or modal particles are nearly absent
    dialogueMechScore = round2(clamp(lowParticlePenalty + manualPenalty, 0, 100));
    dialogueMechHits.push(...manualRes.hits.slice(0, 6));
    dialogueDetail = `对白 ${dialogueChars} 字，口语语气词 ${round2(particlePer500)}/500字，说明书式台词 ${manualRes.total} 处`;
  }
  const dialogueMechanical: NoAiDimensionScore = {
    score: dialogueMechScore,
    hits: dialogueMechHits,
    detail: dialogueDetail,
  };

  const totalScore = round2(
    cliche.score * WEIGHTS.cliche +
      stock.score * WEIGHTS.stock +
      emotion.score * WEIGHTS.emotion +
      template.score * WEIGHTS.template +
      structure.score * WEIGHTS.structure +
      dilution.score * WEIGHTS.dilution +
      formula.score * WEIGHTS.formula +
      defaultword.score * WEIGHTS.defaultword +
      dialogueMechanical.score * WEIGHTS.dialogueMechanical,
  );

  const metrics: NoAiMetrics = {
    totalScore,
    level: classifyNoAiLevel(totalScore),
    dimensions: {
      cliche,
      stock,
      emotion,
      template,
      structure,
      dilution,
      formula,
      defaultword,
      dialogueMechanical,
    },
  };

  if (totalScore >= 60) {
    issues.push({
      code: "noai_severe",
      category: "noai",
      severity: "severe",
      message: `结构性 AI 味偏重（综合分 ${totalScore}/100，等级：${metrics.level}）`,
      quote: [...cliche.hits, ...template.hits, ...emotion.hits].slice(0, 5).join(" / ") || undefined,
      suggestion: "替换高频模板句与段尾升华腔，改用具体动作和带性格毛边的口语对白。",
    });
  } else if (totalScore >= 40) {
    issues.push({
      code: "noai_moderate",
      category: "noai",
      severity: "medium",
      message: `存在较明显 AI 写作痕迹（综合分 ${totalScore}/100，等级：${metrics.level}）`,
      quote: [...cliche.hits, ...template.hits, ...defaultword.hits].slice(0, 5).join(" / ") || undefined,
      suggestion: "重点清理命中的套话词、破折号/对偶排比与机械对白。",
    });
  }

  if (preachRes.total > 0) {
    issues.push({
      code: "ending_preach",
      category: "noai",
      severity: "medium",
      message: `命中段尾/章末说教升华腔（${preachRes.total} 处）`,
      quote: preachRes.hits.slice(0, 3).join(" / "),
      suggestion: "删去旁白强行拔高或替读者下结论的句子，把余味留给具象画面与冲突本身。",
    });
  }

  if (dialogueMechanical.score >= 55) {
    issues.push({
      code: "dialogue_mechanical",
      category: "noai",
      severity: "mild",
      message: `人物对白偏机械/说明书化（${dialogueMechanical.detail}）`,
      quote: dialogueMechanical.hits.slice(0, 3).join(" / ") || undefined,
      suggestion: "拆短大段讲解台词，加入打断、反问、口头禅与潜台词。",
    });
  }

  return { metrics, issues };
}
