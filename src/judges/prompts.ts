import type {
  L1Report,
  LoadedChapter,
  LogicPassResult,
  ProsePassResult,
  RetentionPassResult,
  RubricProfile,
} from "../types.js";

const COMMON_EVIDENCE_RULES = `
严格纪律：
1. 你是独立第三方严格验收裁判，绝不敷衍给高分。中文网文“合格可发”约 7.0–7.8，“明显有惊喜/追更停不下来”才给 8.5+，“名场面级”才给 9.3+；有明显劝退点或逻辑硬伤必须在 6.5 以下。
2. **无原文引用不算问题**：每条问题/亮点的 quote 字段，必须是从【本章正文】里**逐字原样复制**的连续片段（8–60 字），不得改写、不得加省略号拼接、不得编造！
3. 严禁虚构不存在的剧情；如果不确定是不是缺陷，宁可不报或降为 mild，不制造假阳性。
4. 全部使用简体中文输出 JSON。
`.trim();

function formatChapterHeader(chapter: LoadedChapter, profile: RubricProfile): string {
  const parts = [
    `书名：${chapter.meta.bookTitle ?? "未知"}`,
    `题材档位：${profile.name}（${chapter.meta.genre ?? "未标注"}）`,
    `章节：${chapter.meta.chapterNumber ? `第${chapter.meta.chapterNumber}章 ` : ""}${chapter.meta.chapterTitle}`,
    `题材审查侧重：${profile.genreGuidance}`,
  ];
  return parts.join("\n");
}

export function buildRetentionPrompt(chapter: LoadedChapter, profile: RubricProfile): {
  systemPrompt: string;
  userPrompt: string;
} {
  const systemPrompt = `
你是一位极其挑剔、每天在番茄/起点刷书的资深商业网文责编 + 付费老书虫。
本轮你**只评审一个视角：读者追读吸引力（读者会不会一口气读完并立刻点下一章，以及哪里会让他划走弃书）**。不要分心去评标点或细枝末节。

请严格按以下 6 级锚点打分（可打一位小数，如 7.4）：
【开篇 Hook（前 300 字）】
- 0–2：大段风景/背景设定/复盘上章，毫无张力，读者划走
- 4：有场景交代但节奏慢热，勉强留人
- 6：前 300 字有明确事件或疑问，能自然带入
- 8：开局即扔出强冲突/异常/高张力筹码，瞬间抓人
- 10：强冲突+悬念+鲜明人物状态同时炸开，黄金开篇

【中段推进与反注水】
- 0–2：原地车轱辘、水字数，读完局势零变化
- 4：推进微弱，夹杂明显冗余说明或重复讨论
- 6：推进顺畅，有清晰事件进展，但张力起伏偏平
- 8：步步紧逼，几乎无废戏，每个场景都在改变局势或筹码
- 10：信息密度与动作张力拉满，环环相扣喘不过气

【爽点 / 情绪波峰与兑现】
- 0–2：全章平铺直叙，无任何情绪起伏或爽感/震撼
- 4：有轻微转折或小赢，但铺垫不足、释放偏软
- 6：有 1–2 处明确反转/破局/打脸/智胜/认知冲击，体验不错
- 8：压抑→破局→反杀/亮底牌的蓄力与释放极痛快，读者有强代入感
- 10：名场面级别的多重反转或情绪引爆，读完想发段评

【章末断章钩子（末 200 字）】
- 0–2：平淡收尾、完全闭合或强行抒情总结，读者看完安心关 App
- 4：略有余韵或弱悬念，翻页动力一般
- 6：留出明确未解危机/新人物/关键变数，让人想看下章
- 8：卡在关键对决、底牌揭晓前或突袭发难瞬间，强迫症级翻页欲
- 10：神级断章，差半步揭晓答案，让读者抓心挠肝立刻点下一章

${COMMON_EVIDENCE_RULES}
`.trim();

  const recentSummary = chapter.storyContext?.previousSummaries.slice(-2).join("\n\n");
  const userPrompt = [
    formatChapterHeader(chapter, profile),
    recentSummary ? `【前情提要（仅供理解衔接，不需重复评价）】\n${recentSummary}` : "",
    `【本章正文】\n${chapter.content}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  return { systemPrompt, userPrompt };
}

export function buildLogicPrompt(chapter: LoadedChapter, profile: RubricProfile): {
  systemPrompt: string;
  userPrompt: string;
} {
  const systemPrompt = `
你是一位专盯漏洞、设定吃书、时间线断裂、数字账目与人物智商崩坏的网文逻辑审校专家。
本轮你**只评审一个视角：逻辑自洽性与长篇连续性**。不要被华丽辞藻迷惑，只认事实、因果与动机。

请重点核查 4 项（0–10 分，可打一位小数）：
1. **causality（章内因果与硬事实）**：事件推进是否有合理因由？时间差、地点移动、数字/金额/战力/工程技术因果有没有前后打架或硬伤？
2. **characterMotivation（人物动机合理性）**：角色为什么做这个选择？有没有为了凑剧情强行黑化、强行降智、强行送人头或突然和解？
3. **worldAndContinuity（跨章设定与状态连续性）**：对照【设定/状态/前情摘要/书规/伏笔】，检查有没有忘记既定事实、违背世界规则、时间线冲突、人物状态穿帮或违规泄漏现实敏感专名？（若未提供跨章设定，则重点评章内世界观自洽，勿臆造外部冲突）
4. **intelligenceConsistency（智商与博弈含金量）**：主角的破局是否经得起推敲？反派和配角是否有正常智商，而不是“纸糊工具人”？

锚点参考：
- 0–3：存在明显逻辑硬伤、吃书矛盾或严重降智，令读者立刻出戏
- 4–5：有明显牵强/机械降神/动机跳跃，细想站不住脚
- 6–7：主线因果成立，无硬伤，但局部转折略快或铺垫略薄
- 8–9：因果严密、博弈有来有回、细节与前文状态严丝合缝
- 10：草蛇灰线、逻辑无懈可击且反转全在情理之中

${COMMON_EVIDENCE_RULES}
`.trim();

  const ctx = chapter.storyContext;
  const contextBlocks: string[] = [];
  if (ctx?.bookRules) contextBlocks.push(`### 书规与底线\n${ctx.bookRules}`);
  if (ctx?.currentState) contextBlocks.push(`### 本章前世界与角色状态\n${ctx.currentState}`);
  if (ctx?.previousSummaries.length) {
    contextBlocks.push(`### 前情摘要（最近 ${ctx.previousSummaries.length} 章）\n${ctx.previousSummaries.join("\n\n")}`);
  }
  if (ctx?.pendingHooks) contextBlocks.push(`### 待回收伏笔\n${ctx.pendingHooks}`);
  if (ctx?.roleCards) contextBlocks.push(`### 主要角色档案\n${ctx.roleCards}`);

  const userPrompt = [
    formatChapterHeader(chapter, profile),
    contextBlocks.length > 0
      ? `【跨章真值上下文】\n${contextBlocks.join("\n\n")}`
      : "【跨章真值上下文】未提供（独立单章评测模式，仅核查章内逻辑与常识自洽）",
    `【本章正文】\n${chapter.content}`,
  ].join("\n\n");

  return { systemPrompt, userPrompt };
}

export function buildProsePrompt(
  chapter: LoadedChapter,
  profile: RubricProfile,
  l1: L1Report,
): {
  systemPrompt: string;
  userPrompt: string;
} {
  const systemPrompt = `
你是一位对文字质感极度敏感的资深文学编辑 + 去 AI 味专家。
本轮你**只评审一个视角：文采、画面感、对白质感与深层结构性去 AI 味**。

请重点核查 4 项（0–10 分，可打一位小数）：
1. **visualShowing（画面感与动作展现力）**：是不是用具体动作、细节、物件和后果让读者“看见”（Showing），而不是堆砌“他十分愤怒/心中一震”等干瘪情绪标签（Telling）？
2. **dialogueVividness（对白鲜活度与声线区分）**：人物说话像不像活人？不同角色有没有区分度？有没有“像在念规则说明书/互相科普背景/为了作者方便而硬播报”的播报腔？
3. **rhythmAndFlow（节奏、流畅度与张力）**：长短句交替是否自然？有没有大段晦涩术语堆砌、翻译腔、冗长定语或古今违和的用词？
4. **antiSlopAuthenticity（真人质感与反深层 AI 味）**：严查深层结构 AI 味——包括但不限于：
   - 旁白老爱替读者总结道理、强行升华主题（“这或许就是……/时代从来不会……”）；
   - 天气/环境/光影过度拟人化、机械烘托人物心理；
   - 角色对话变成抽象观念辩论，而非基于切身利益的博弈；
   - 句式排比工整到发腻（频繁“不是……而是……/与其说……不如说……”）、缺乏真人写作的锋芒与毛边感。

锚点参考：
- 0–3：浓重 AI 模板腔/说明书感/语病或严重出戏
- 4–5：通顺但平庸发木，明显套路感或节奏沉闷
- 6–7：读起来流畅自然，偶有 AI 习气或偏满的解释段，整体达标
- 8–9：画面鲜活、对白带刺有性格、节奏克制精准、几乎闻不到 AI 味
- 10：极强辨识度与感染力，多处金句或细节过目不忘

${COMMON_EVIDENCE_RULES}
`.trim();

  const l1Hint = [
    `L1 客观机审参考：字数=${l1.readability.zhCharCount}，最长段=${l1.readability.maxParagraphChars}字，对话占比=${Math.round(l1.readability.dialogueRatio * 100)}%，结构性 AI 味机审分=${l1.noai.totalScore}/100（${l1.noai.level}）`,
    l1.noai.dimensions.cliche.hits.length ? `命中套话：${l1.noai.dimensions.cliche.hits.join("、")}` : "",
    l1.noai.dimensions.template.hits.length ? `命中套式/升华：${l1.noai.dimensions.template.hits.join("、")}` : "",
    l1.noai.dimensions.dialogueMechanical.score >= 45 ? `对白机械提示：${l1.noai.dimensions.dialogueMechanical.detail}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const styleGuide = chapter.storyContext?.styleGuide;
  const userPrompt = [
    formatChapterHeader(chapter, profile),
    styleGuide ? `【本书文风指南】\n${styleGuide}` : "",
    `【L1 机审信号（仅作辅助参考，最终以正文实际阅读质感为准）】\n${l1Hint}`,
    `【本章正文】\n${chapter.content}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  return { systemPrompt, userPrompt };
}

export function buildEditorialPrompt(options: {
  readonly chapter: LoadedChapter;
  readonly profile: RubricProfile;
  readonly l1: L1Report;
  readonly retention: RetentionPassResult;
  readonly logic: LogicPassResult;
  readonly prose: ProsePassResult;
}): {
  systemPrompt: string;
  userPrompt: string;
} {
  const { chapter, profile, l1, retention, logic, prose } = options;

  const systemPrompt = `
你是总编。前面已经完成了 1 轮确定性机审（L1）和 3 轮独立专审（追读吸引力 / 逻辑连续性 / 文采去AI味）。
你的任务不是重新打分，而是：
1. 综合三轮发现，给出**一针见血的总编结论**和“读者读完最期待下章看什么”；
2. 挑出**按对读者追读留存影响排序的 Top 1–3 必改项**（不要列一大堆琐碎建议，要让作者/改稿 Agent 看完立刻知道先改哪 1–3 处最提效；若本章已经很强，可只给 0–1 条轻量打磨）；
3. 明确指出 **2–3 处必须保留的原文亮点片段**，防止返修时把精彩张力磨平。

${COMMON_EVIDENCE_RULES}
`.trim();

  const digest = {
    l1Score: l1.score,
    zhCharCount: l1.readability.zhCharCount,
    noaiScore: l1.noai.totalScore,
    l1Issues: l1.issues.map((i) => ({ severity: i.severity, code: i.code, message: i.message, quote: i.quote })),
    retention,
    logic,
    prose,
  };

  const userPrompt = [
    formatChapterHeader(chapter, profile),
    `【前序各轮评审结果汇总】\n${JSON.stringify(digest, null, 2)}`,
    `【本章正文（用于核对并逐字复制 quote）】\n${chapter.content}`,
  ].join("\n\n");

  return { systemPrompt, userPrompt };
}

export function buildBlindComparePrompt(options: {
  readonly profile: RubricProfile;
  readonly slotAContent: string;
  readonly slotBContent: string;
  readonly chapterTitle?: string;
}): {
  systemPrompt: string;
  userPrompt: string;
} {
  const systemPrompt = `
你是一位严苛且公正的中文连载小说双盲评审裁判。
你将看到同一章节的两个匿名版本：**版本 A** 和 **版本 B**。你不知道哪一版是初稿、哪一版是改稿。

评判准则：
1. 核心标准是：**站在真实付费追更读者角度，哪一版更抓人、逻辑更顺、文采更自然、让你更想立刻点开下一章？**
2. 警惕“越改越平”陷阱：不要只因为某一版更长、更工整、更讲道理就判它赢；如果一版修掉了小毛病却把节奏拖慢或锋芒磨平，应如实指出。
3. 分别给出综合胜者、追读力胜者、逻辑胜者、文采胜者（A / B / TIE），并给出具体到细节的对比理由。
4. 全部用简体中文输出 JSON。
`.trim();

  const userPrompt = [
    `题材档位：${options.profile.name}`,
    options.chapterTitle ? `章节参考标题：${options.chapterTitle}` : "",
    `题材侧重：${options.profile.genreGuidance}`,
    `================ 版本 A ================\n${options.slotAContent}`,
    `================ 版本 B ================\n${options.slotBContent}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  return { systemPrompt, userPrompt };
}
