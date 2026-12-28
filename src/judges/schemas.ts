import { z } from "zod";
import { SeveritySchema } from "../types.js";

const ScoreField = z.number().min(0).max(10);

export const EvidenceIssueSchema = z.object({
  severity: SeveritySchema,
  title: z.string().min(1),
  quote: z.string().min(1),
  contextQuote: z.string().optional(),
  explanation: z.string().min(1),
  fixSuggestion: z.string().min(1),
});

export const RetentionPassSchema = z.object({
  scores: z.object({
    openingHook: ScoreField,
    midProgression: ScoreField,
    climaxAndPayoff: ScoreField,
    cliffhanger: ScoreField,
    freshnessAndVariation: ScoreField,
    overall: ScoreField,
  }),
  summary: z.string().min(1),
  strengths: z.array(z.string()),
  dropOffRisks: z.array(EvidenceIssueSchema),
});

export const LogicPassSchema = z.object({
  scores: z.object({
    causality: ScoreField,
    characterMotivation: ScoreField,
    worldAndContinuity: ScoreField,
    intelligenceConsistency: ScoreField,
    overall: ScoreField,
  }),
  summary: z.string().min(1),
  verifiedFactsChecked: z.array(z.string()),
  issues: z.array(EvidenceIssueSchema),
});

export const ProsePassSchema = z.object({
  scores: z.object({
    visualShowing: ScoreField,
    dialogueVividness: ScoreField,
    rhythmAndFlow: ScoreField,
    antiSlopAuthenticity: ScoreField,
    overall: ScoreField,
  }),
  styleTags: z.array(z.string()),
  summary: z.string().min(1),
  standoutLines: z.array(z.string()),
  issues: z.array(EvidenceIssueSchema),
});

export const EditorialVerdictPassSchema = z.object({
  summary: z.string().min(1),
  readerExpectationNextChapter: z.string().min(1),
  topFixes: z.array(
    z.object({
      priority: z.number().int().min(1).max(5),
      dimension: z.enum(["retention", "logic", "prose", "l1"]),
      severity: SeveritySchema,
      title: z.string().min(1),
      quote: z.string().min(1),
      action: z.string().min(1),
    }),
  ),
  preserveHighlights: z.array(
    z.object({
      quote: z.string().min(1),
      reason: z.string().min(1),
    }),
  ),
});

export const BlindCompareRoundSchema = z.object({
  winner: z.enum(["A", "B", "TIE"]),
  retentionWinner: z.enum(["A", "B", "TIE"]),
  logicWinner: z.enum(["A", "B", "TIE"]),
  proseWinner: z.enum(["A", "B", "TIE"]),
  reasoning: z.string().min(1),
  aStrengths: z.array(z.string()),
  bStrengths: z.array(z.string()),
});

export const ArcAuditPassSchema = z.object({
  scores: z.object({
    structureVariety: ScoreField,
    castAndThreadBalance: ScoreField,
    stakesAndCost: ScoreField,
    pacingBreathing: ScoreField,
    foreshadowingReadiness: ScoreField,
    overall: ScoreField,
  }),
  summary: z.string().min(1),
  mustKeepStrengths: z.array(z.string()),
  macroIssues: z.array(
    z.object({
      severity: SeveritySchema,
      category: z.enum([
        "structure_repetition",
        "cast_imbalance",
        "hook_stall",
        "stakes_and_cost",
        "pacing_fatigue",
        "foreshadowing_gap",
        "motif_overuse",
      ]),
      title: z.string().min(1),
      detail: z.string().min(1),
      affectedChapters: z.array(z.number().int().min(1)),
      steeringAction: z.string().min(1),
    }),
  ),
  nextChapterDirectives: z.array(z.string()),
  cooldownMotifs: z.array(z.string()),
});

const EVIDENCE_ISSUE_JSON_SCHEMA = {
  type: "object",
  properties: {
    severity: { type: "string", enum: ["severe", "medium", "mild"] },
    title: { type: "string", description: "简短问题标题（15字以内）" },
    quote: { type: "string", description: "必须从章节原文逐字复制的连续短句（8-60字），严禁改写或编造" },
    explanation: { type: "string", description: "为什么会劝退读者或存在缺陷" },
    fixSuggestion: { type: "string", description: "具体、最小成本的改稿方案" },
  },
  required: ["severity", "title", "quote", "explanation", "fixSuggestion"],
};

const LOGIC_ISSUE_JSON_SCHEMA = {
  type: "object",
  properties: {
    severity: { type: "string", enum: ["severe", "medium", "mild"] },
    title: { type: "string", description: "简短问题标题（15字以内）" },
    quote: { type: "string", description: "必须从【本章正文】逐字复制的连续短句（8-60字），严禁改写或编造" },
    contextQuote: {
      type: "string",
      description: "若指控跨章吃书/违背前情或书规，必须从【跨章真值上下文】逐字复制对照短句（8-60字）；纯章内逻辑问题填空字符串",
    },
    explanation: { type: "string", description: "为什么构成逻辑漏洞、吃书或降智" },
    fixSuggestion: { type: "string", description: "具体、最小成本的改稿方案" },
  },
  required: ["severity", "title", "quote", "contextQuote", "explanation", "fixSuggestion"],
};

export const RETENTION_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    scores: {
      type: "object",
      properties: {
        openingHook: { type: "number", description: "开篇前300字抓手，0-10" },
        midProgression: { type: "number", description: "中段实质剧情推进与反注水，0-10" },
        climaxAndPayoff: { type: "number", description: "爽点/反转/情绪波峰密度与兑现感，0-10" },
        cliffhanger: { type: "number", description: "章末200字断章钩子与翻页驱动力，0-10" },
        freshnessAndVariation: {
          type: "number",
          description: "跨章新鲜度与结构变奏（对照前文结构指纹，避免同一场景/破局/打脸分镜连续套娃，独立单章按章内变奏评），0-10",
        },
        overall: { type: "number", description: "读者追读吸引力综合分，0-10" },
      },
      required: ["openingHook", "midProgression", "climaxAndPayoff", "cliffhanger", "freshnessAndVariation", "overall"],
    },
    summary: { type: "string", description: "站在挑剔付费读者角度的一段总评（80-160字）" },
    strengths: {
      type: "array",
      items: { type: "string" },
      description: "2-4条最抓人的亮点",
    },
    dropOffRisks: {
      type: "array",
      items: EVIDENCE_ISSUE_JSON_SCHEMA,
      description: "最多列出4条最可能导致读者中途划走或弃书的风险点，按严重度排序；没有则为空数组",
    },
  },
  required: ["scores", "summary", "strengths", "dropOffRisks"],
};

export const LOGIC_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    scores: {
      type: "object",
      properties: {
        causality: { type: "number", description: "章内事件因果闭环与时间/数字自洽，0-10" },
        characterMotivation: { type: "number", description: "人物动机与行为合理性，0-10" },
        worldAndContinuity: { type: "number", description: "跨章设定/时间线/角色状态/伏笔衔接一致性，0-10" },
        intelligenceConsistency: { type: "number", description: "主角与反派智商在线度（无强行降智/机械降神），0-10" },
        overall: { type: "number", description: "逻辑与连续性综合分，0-10" },
      },
      required: ["causality", "characterMotivation", "worldAndContinuity", "intelligenceConsistency", "overall"],
    },
    summary: { type: "string", description: "逻辑与设定连贯性总评（80-160字）" },
    verifiedFactsChecked: {
      type: "array",
      items: { type: "string" },
      description: "本章已核对且成立的关键事实/时间线/规则点（2-5条）",
    },
    issues: {
      type: "array",
      items: LOGIC_ISSUE_JSON_SCHEMA,
      description: "最多列出4条确凿的逻辑漏洞、吃书矛盾或人物降智问题；没有则为空数组",
    },
  },
  required: ["scores", "summary", "verifiedFactsChecked", "issues"],
};

export const PROSE_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    scores: {
      type: "object",
      properties: {
        visualShowing: { type: "number", description: "画面感与动作展现力（Showing vs Telling），0-10" },
        dialogueVividness: { type: "number", description: "人物对话鲜活度、口语毛边与声线区分度，0-10" },
        rhythmAndFlow: { type: "number", description: "长短句与段落呼吸感、语言张力，0-10" },
        antiSlopAuthenticity: { type: "number", description: "真人质感与反结构性AI味（无旁白说教/套路抒情/机械工整），0-10" },
        overall: { type: "number", description: "文采与表现力综合分，0-10" },
      },
      required: ["visualShowing", "dialogueVividness", "rhythmAndFlow", "antiSlopAuthenticity", "overall"],
    },
    styleTags: {
      type: "array",
      items: { type: "string" },
      description: "3-5个客观定性文风标签（如：冷硬利落、对话带刺、市井烟火气、偏说明书感等）",
    },
    summary: { type: "string", description: "文采与文风质感总评（80-160字）" },
    standoutLines: {
      type: "array",
      items: { type: "string" },
      description: "1-3句本章写得最出彩的原文短句（逐字引用）",
    },
    issues: {
      type: "array",
      items: EVIDENCE_ISSUE_JSON_SCHEMA,
      description: "最多列出4条最破坏阅读质感的文笔/对话/深层AI味问题；没有则为空数组",
    },
  },
  required: ["scores", "styleTags", "summary", "standoutLines", "issues"],
};

export const EDITORIAL_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    summary: { type: "string", description: "主编视角的最终验收结论摘要（100-180字）" },
    readerExpectationNextChapter: { type: "string", description: "普通读者读完本章后对下一章最核心的期待是什么" },
    topFixes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          priority: { type: "integer", description: "优先级 1-3，1 最紧急" },
          dimension: { type: "string", enum: ["retention", "logic", "prose", "l1"] },
          severity: { type: "string", enum: ["severe", "medium", "mild"] },
          title: { type: "string" },
          quote: { type: "string", description: "必须逐字引用章节原文的连续短句（8-60字）" },
          action: { type: "string", description: "具体、边界清晰的改稿指令，不要泛泛而谈" },
        },
        required: ["priority", "dimension", "severity", "title", "quote", "action"],
      },
      description: "按对读者留存影响排序的 Top 1-3 必改项；若本章表现优异无需大改可仅列 0-1 条轻量打磨项",
    },
    preserveHighlights: {
      type: "array",
      items: {
        type: "object",
        properties: {
          quote: { type: "string", description: "必须逐字引用原文中必须保留的精彩短句（8-60字）" },
          reason: { type: "string", description: "为什么这段亮点绝不能在改稿时被磨平" },
        },
        required: ["quote", "reason"],
      },
      description: "2-3处改稿时必须保留的精彩片段与锋芒亮点",
    },
  },
  required: ["summary", "readerExpectationNextChapter", "topFixes", "preserveHighlights"],
};

export const BLIND_COMPARE_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    winner: { type: "string", enum: ["A", "B", "TIE"], description: "综合更值得追更的一版" },
    retentionWinner: { type: "string", enum: ["A", "B", "TIE"] },
    logicWinner: { type: "string", enum: ["A", "B", "TIE"] },
    proseWinner: { type: "string", enum: ["A", "B", "TIE"] },
    reasoning: { type: "string", description: "120-240字具体对比理由，指出核心差异点，避免空泛表扬" },
    aStrengths: { type: "array", items: { type: "string" }, description: "版本A相对更强的1-3点" },
    bStrengths: { type: "array", items: { type: "string" }, description: "版本B相对更强的1-3点" },
  },
  required: ["winner", "retentionWinner", "logicWinner", "proseWinner", "reasoning", "aStrengths", "bStrengths"],
};

export const ARC_AUDIT_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    scores: {
      type: "object",
      properties: {
        structureVariety: { type: "number", description: "近阶段场景/冲突/破局/爽点结构的多样性与反套娃度，0-10" },
        castAndThreadBalance: { type: "number", description: "核心角色出场均衡度、反派层次与明暗双线咬合度，0-10" },
        stakesAndCost: { type: "number", description: "博弈风险、主角真实代价/挫折感与两难取舍厚度，0-10" },
        pacingBreathing: { type: "number", description: "张弛节奏与人物日常烟火气呼吸感，0-10" },
        foreshadowingReadiness: { type: "number", description: "对照后续大纲关键节点，当前是否提前埋下足够的人物与事件草蛇灰线，0-10" },
        overall: { type: "number", description: "区间长篇叙事健康度综合分，0-10" },
      },
      required: [
        "structureVariety",
        "castAndThreadBalance",
        "stakesAndCost",
        "pacingBreathing",
        "foreshadowingReadiness",
        "overall",
      ],
    },
    summary: { type: "string", description: "120-220字宏观总编体检结论，直指当前区间最突出的长处与结构病灶" },
    mustKeepStrengths: {
      type: "array",
      items: { type: "string" },
      description: "2-4条当前区间表现极佳、下阶段写作必须原样保持的核心亮点",
    },
    macroIssues: {
      type: "array",
      items: {
        type: "object",
        properties: {
          severity: { type: "string", enum: ["severe", "medium", "mild"] },
          category: {
            type: "string",
            enum: [
              "structure_repetition",
              "cast_imbalance",
              "hook_stall",
              "stakes_and_cost",
              "pacing_fatigue",
              "foreshadowing_gap",
              "motif_overuse",
            ],
          },
          title: { type: "string", description: "简短问题标题（18字以内）" },
          detail: { type: "string", description: "基于多章事实的宏观诊断分析" },
          affectedChapters: { type: "array", items: { type: "integer" } },
          steeringAction: { type: "string", description: "针对未来1-3章的具体、可执行写前纠偏措施" },
        },
        required: ["severity", "category", "title", "detail", "affectedChapters", "steeringAction"],
      },
      description: "按严重度排序的 1-6 条跨章宏观问题（无明显问题时可留空）",
    },
    nextChapterDirectives: {
      type: "array",
      items: { type: "string" },
      description: "给下一阶段（未来1-3章）规划器的 3-5 条硬性可执行创作指令，直接、具体、不空泛",
    },
    cooldownMotifs: {
      type: "array",
      items: { type: "string" },
      description: "未来 3-5 章建议暂停/冷却的透支意象、道具、微动作或固定套路（每项简短明确）",
    },
  },
  required: ["scores", "summary", "mustKeepStrengths", "macroIssues", "nextChapterDirectives", "cooldownMotifs"],
};
