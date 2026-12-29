import type {
  ArcFatigueMetrics,
  L1Report,
  LoadedChapter,
  LogicPassResult,
  PreviousChapterSnippet,
  ProsePassResult,
  RetentionPassResult,
  RubricProfile,
  StructuredChapterSummary,
  StructuredHookEntry,
  WritingMode,
} from "../types.js";

const COMMON_EVIDENCE_RULES = `
严格纪律：
1. 你是独立第三方严格验收裁判，绝不敷衍给高分，严禁分数通胀扎堆（禁止把好章差章统统打在 7.8–8.2 之间！）：
   - 6.0–6.7：勉强能读，但存在明显拖沓、套娃或硬伤，必须返修；
   - 6.8–7.4：普通合格连载水准，能顺畅读完但缺乏记忆点，或带 2–3 处中度瑕疵；
   - 7.5–8.2：扎实亮眼的高留存章，节奏/逻辑/转译有明显抓手且硬伤极少；
   - 8.3–9.0：极少见的王炸精品章，读完让人迫不及待点下一章并想发段评；
   - 9.1+：全书名场面级，极其克制使用。
   若本章存在 ≥2 处确凿中度问题，该维综合分原则上不得超过 7.5；存在严重硬伤或明显套娃不得超过 6.5。
2. **无原文引用不算问题**：每条问题/亮点的 quote 字段，必须是从【本章正文】里**逐字原样复制**的连续片段（8–60 字），不得改写、不得加省略号拼接、不得编造！
3. 严禁虚构不存在的剧情；如果不确定是不是缺陷，宁可不报或降为 mild，不制造假阳性。
4. 全部使用简体中文输出 JSON。
`.trim();

function formatChapterHeader(chapter: LoadedChapter, profile: RubricProfile): string {
  const parts = [
    `书名：${chapter.meta.bookTitle ?? "未知"}`,
    `题材档位：${profile.name}（${chapter.meta.genre ?? "未标注"}）`,
    ...(chapter.meta.writingMode === "discovery"
      ? ["创作模式：每日灵感串联（discovery 开放沙盘，无预设百章硬剧本）"]
      : []),
    `章节：${chapter.meta.chapterNumber ? `第${chapter.meta.chapterNumber}章 ` : ""}${chapter.meta.chapterTitle}`,
    `题材审查侧重：${profile.genreGuidance}`,
  ];
  if (profile.preserveStrengths?.length) {
    parts.push(`本书正向亮点基因（严禁误判为套路）：${profile.preserveStrengths.join("；")}`);
  }
  return parts.join("\n");
}

function formatRecentStructureFingerprints(chapter: LoadedChapter): string | undefined {
  const structured = chapter.storyContext?.structuredSummaries;
  if (structured && structured.length > 0) {
    return structured
      .slice(-6)
      .map((s) => {
        const meta = [s.chapterType, s.mood].filter(Boolean).join(" | ");
        const eventBrief = (s.events ?? "").slice(0, 160);
        const charBrief = s.characters ? `人物:${s.characters.slice(0, 60)}` : "";
        return `- 第${s.chapter}章《${s.title}》${meta ? ` [${meta}]` : ""}${charBrief ? ` (${charBrief})` : ""}：${eventBrief}`;
      })
      .join("\n");
  }
  const fallback = chapter.storyContext?.previousSummaries.slice(-2).join("\n\n");
  return fallback || undefined;
}

export function buildRetentionPrompt(
  chapter: LoadedChapter,
  profile: RubricProfile,
  l1?: L1Report,
): {
  systemPrompt: string;
  userPrompt: string;
} {
  const criteria = profile.retentionCriteria;
  const isRealistic = profile.narrativeStyle === "realistic-drama" || profile.narrativeStyle === "literary";
  const readerPersona =
    criteria?.readerPersona ??
    (isRealistic
      ? "一位极其挑剔、既懂现实质感又深谙连载追读规律的资深长篇编辑 + 挑剔老读者"
      : "一位极其挑剔、每天在番茄/起点刷书的资深商业网文责编 + 付费老书虫");

  const preserveListText = profile.preserveStrengths?.length
    ? profile.preserveStrengths.join("、")
    : "本书已确立的核心风格质感、真实博弈筹码与有效推进节奏";

  const antiPatternNote =
    criteria?.antiPatternNote ??
    (isRealistic
      ? `**关键守则：尊重写实/小人物题材节奏 ≠ 放任注水！**
- 本书的正向核心基因（${preserveListText}）属于**必须保护的优点**，绝不因为“没有廉价打脸反杀、没有主角拍桌掀盘、收尾偏克制沉重”而机械扣分；
- 你真正要严查的是：**连续多章陷入同一种场景闭环、情绪原地打转无局势变化、纯开会念经注水，或为了制造爽感把现实小人物强行写悬浮**。`
      : `**关键守则：反套娃 ≠ 反核心看点！**
- 本书的正向核心基因（${preserveListText}）属于**必须保护的优点**，绝不扣分；
- 你真正要严查的是：**连续多章陷入同一种场景闭环、同一套解题/打脸分镜、同一个脸谱沙包反复送脸，导致读者提前猜出整章套路而审美疲劳**。`);

  const payoffLabel =
    criteria?.payoffLabel ?? (isRealistic ? "情绪张力 / 现实共鸣与生存波峰" : "爽点 / 情绪波峰与兑现");

  const payoffAnchors =
    criteria?.payoffAnchors ??
    (isRealistic
      ? `- 0–2：全章平铺直叙、流水账，既无生存/现实压迫也无情感触动
- 4：有轻微境遇起伏或小插曲，但铺垫不足、情绪隔靴搔痒
- 6：有 1–2 处扎实的现实碰撞、微胜利、艰难妥协或人物命运刺痛点，读来真实有代入感
- 8：压抑积累→艰难抉择/守住底线/残酷真相落地极具现实穿透力，读完胸口发紧或深有共鸣
- 10：教科书级现实群像名场面，克制白描却后劲极强，让人忍不住回味与讨论`
      : `- 0–2：全章平铺直叙，无任何情绪起伏或爽感/震撼
- 4：有轻微转折或小赢，但铺垫不足、释放偏软
- 6：有 1–2 处明确反转/破局/打脸/智胜/认知冲击，体验不错
- 8：压抑→破局→反杀/亮底牌的蓄力与释放极痛快，读者有强代入感
- 10：名场面级别的多重反转或情绪引爆，读完想发段评`);

  const cliffhangerAnchors =
    criteria?.cliffhangerAnchors ??
    (isRealistic
      ? `- 0–2：机械总结道理或完全松懈断档，读者看完毫无继续看人物命运的念头
- 4：略有余韵但下步生存悬念偏弱，翻页动力一般
- 6：留出清晰的现实危机、职场变数、关系裂痕或克制余味，让人牵挂下章走向
- 8：落在命运抉择边缘、突如其来的现实冲击或静水深流的一句潜台词上，极强追读牵引力
- 10：神级收尾，画面感、命运悬念与现实余味融为一体，让人立刻想点下一章`
      : `- 0–2：平淡收尾、完全闭合或强行抒情总结，读者看完安心关 App
- 4：略有余韵或弱悬念，翻页动力一般
- 6：留出明确未解危机/新人物/关键变数，让人想看下章
- 8：卡在关键对决、底牌揭晓前或突袭发难瞬间，强迫症级翻页欲
- 10：神级断章，差半步揭晓答案，让读者抓心挠肝立刻点下一章`);

  const freshnessExamples =
    criteria?.freshnessExamples ??
    (isRealistic
      ? "连续多章重复同一种开会/写周报/加班抱怨循环、相同情绪发泄套路、缺少新切面与生活呼吸感"
      : "连续多章重复同一类过关/打脸循环、高潮视觉锚点雷同、连续绷紧无任何呼吸变奏");

  const systemPrompt = `
你是${readerPersona}。
本轮你**只评审一个视角：读者追读吸引力（读者会不会一口气读完并立刻点下一章，以及连读下来哪里会让他审美疲劳或划走弃书）**。不要分心去评标点或细枝末节。

${antiPatternNote}

请严格按以下 6 级锚点打分（可打一位小数，如 7.4）：
【开篇 Hook（前 300 字）】
- 0–2：大段风景/背景设定/复盘上章，毫无张力，读者划走
- 4：有场景交代但节奏慢热，勉强留人
- 6：前 300 字有明确事件、处境张力或疑问，能自然带入
- 8：开局即扔出尖锐处境/异常信号/高张力筹码，瞬间抓人
- 10：强张力+悬念+鲜明人物状态同时立住，黄金开篇

【中段推进与反注水】
- 0–2：原地车轱辘、水字数，读完局势零变化
- 4：推进微弱，夹杂明显冗余说明或重复讨论
- 6：推进顺畅，有清晰事件或关系进展，但张力起伏偏平
- 8：步步紧逼，几乎无废戏，每个场景都在改变局势、筹码或人物关系
- 10：信息密度与戏剧张力拉满，环环相扣喘不过气

【${payoffLabel}】
${payoffAnchors}

【章末断章钩子（末 200 字）】
${cliffhangerAnchors}

【跨章新鲜度与结构变奏（freshnessAndVariation）】
- 0–3：严重套娃！直接照搬近 2–4 章几乎完全相同的地点闭环、事件公式和旁观者反应链（读者看开头就知道结局每一拍），审美疲劳严重
- 4–5.4：较明显套娃或结构单一（如${freshnessExamples}），需要换轨变奏
- 6–7.5：主线连贯且有局部新意，虽延续当前阶段主线，但视角、筹码、人际变量或推进路径有明显变化
- 8–10：精彩变奏！切换了新切面/新博弈维度/新视角或引入不可逆真实代价，连读下来惊喜感强、绝不腻味
（注：若未提供前文结构指纹，按本章内部节奏变化与新意正常打分，不凭空扣分。）

注意：overall 综合分应如实反映 freshnessAndVariation 的拖累——如果单章工整但已经是连续第 3 次套娃同款分镜，overall 绝不能盲目给 8.0+。

${COMMON_EVIDENCE_RULES}
`.trim();

  const recentFingerprints = formatRecentStructureFingerprints(chapter);
  const fatigueHints: string[] = [];
  if (l1?.arcFatigue) {
    if (l1.arcFatigue.cooldownMotifs.length > 0) {
      fatigueHints.push(`近 ${l1.arcFatigue.windowSize} 章已高频透支意象：${l1.arcFatigue.cooldownMotifs.join("、")}`);
    }
    if (l1.arcFatigue.consecutiveHighTensionChapters >= 4) {
      fatigueHints.push(`已连续 ${l1.arcFatigue.consecutiveHighTensionChapters} 章全程高紧绷无日常呼吸缓冲`);
    }
  }

  const userPrompt = [
    formatChapterHeader(chapter, profile),
    recentFingerprints ? `【近阶段前文结构指纹（用于判断跨章套娃与变奏新鲜度）】\n${recentFingerprints}` : "",
    fatigueHints.length > 0 ? `【L1 跨章疲劳辅助信号】\n${fatigueHints.join("\n")}` : "",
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
  const discoveryLogicNote =
    chapter.meta.writingMode === "discovery"
      ? "\n- **每日灵感串联模式（discovery）特别守则**：本书不按预先写死的百章大纲填空，允许本章自然引入新鲜日常切面、新事件或新支线——**严禁因剧情未遵循某种预设大纲走向而扣分**；请重点把关：新长出的情节是否与【已发生前文事实、人物性格边界、量化账本与信息时滞】严丝合缝，且不沦为与前文主干彻底割裂的孤立段子。"
      : "";

  const systemPrompt = `
你是一位专盯漏洞、设定吃书、时间线断裂、数字账目、物理常识穿帮与人物智商崩坏的网文逻辑审校专家。
本轮你**只评审一个视角：逻辑自洽性与长篇连续性**。不要被爽感或华丽辞藻迷惑，只认事实、物理约束、因果与动机。${discoveryLogicNote}

请重点核查 4 项（0–10 分，可打一位小数）：
1. **causality（章内因果与硬事实）**：事件推进是否有合理因由？物理/工程条件、信号/联网状态、时间差、地点移动、数字/金额/耗时账目有没有前后打架或硬穿帮？
2. **characterMotivation（人物动机合理性）**：角色（尤其反派与保守派）为什么做这个选择？有没有交代背后的利益/立场，还是为了凑打脸剧情强行黑化、强行降智、当众自爆送人头？
3. **worldAndContinuity（跨章设定、状态连续性与平台内容安全红线）**：对照【设定/状态/前情摘要/书规/伏笔】及番茄小说《内容安全须知》（7231069121566212151），检查有没有忘记既定事实、违背世界规则、时间线冲突、人物状态穿帮、违规泄漏现实敏感专名，或触碰平台内容安全红线与机审高危误伤词句？（若未提供跨章设定，则重点评章内世界观自洽与平台合规，勿臆造外部冲突）
4. **intelligenceConsistency（智商、博弈含金量与代价真实度）**：
   - 主角的破局是否经得起工程与商业推敲，而非“一夜灵光一闪、无伤全能碾压”？
   - 反派和配角是否有正常智商与独立利益逻辑，而不是“只会冷笑使绊子然后被秒打脸的纸糊工具人”？
   - 长期高风险博弈中，主角是否承担了真实的摩擦、损失或两难代价？

**严重度（severity）硬性定级红线（务必严格执行，勿把确凿硬伤降格为 medium 放行）**：
- 凡同时满足“原文可逐字定位”且属于以下三类之一的，**必须定级为 \`severe\`**：
  1. **硬事实/制度/时空穿帮**：直接违背本章或前文已明确建立的硬约束（例如：物理/工程条件前后打架、时间或金额/人数/指标账目出现无法自圆其说的硬矛盾、无视已设定的审批/权限/信息传递时滞而跨时空知情或越权操作）。
  2. **对手/上司/配角明显降智自爆送脸**：在明知有硬约束、留痕或高层在场的条件下，毫无合理利益动机地强行下达必炸/违法/自毁式蠢命令，只为让主角当众打脸。
  3. **番茄平台内容安全红线违规（零容忍）**：章节标题或正文触碰番茄小说《内容安全须知》红线——包括涉政负面或危害国家安全/国家统一、歪曲抹黑近代史或民族英烈、宣扬邪教与封建迷信、宣扬黄赌毒或违法犯罪教学、低俗色情擦边与意淫、未成年人负面导向（早恋/霸凌/抽烟/斗殴/详细描写压力诱发自杀倾向等）、生理不适血腥或极端暴力宣扬、宣扬错误三观或恶意挑拨性别阶级对立、侵害现实企业/模型/人物名称权或名誉权、夹杂外链广告或吐槽平台。
- 若正文无真实违规但存在**明显易撞平台机审词库的高危歧义措辞**（如“插死”“暗病”、易引发低俗联想的曲线或蛇形捅刺比喻、脱离语境孤立提“药先留着/拿药”、单章密集堆砌“死”字组合词、无必要“【...】”标记或暗号式裸数字分数），**应定级为 \`medium\` 并给出明确安全平替建议**；局部细节瑕疵、轻微节奏压缩、次要配角铺垫偏薄按正常标准定为 \`medium\` 或 \`mild\`，切勿滥标 \`severe\`。
- **跨章吃书双边举证**：若指控本章与前文摘要、状态、角色设定或书规矛盾，必须在 \`contextQuote\` 字段逐字复制【跨章真值上下文】中对应的原始短句（8–60 字）；纯章内逻辑漏洞则把 \`contextQuote\` 留空字符串 \`""\`。

锚点参考：
- 0–3：存在明显逻辑硬伤、物理穿帮、吃书矛盾或严重降智，令读者立刻出戏
- 4–5：有明显牵强/机械降神/动机跳跃/反派送脸，细想站不住脚
- 6–7：主线因果成立，无硬穿帮，但局部转折偏快、主角代价偏轻或铺垫略薄
- 8–9：因果严密、博弈有来有回、对手立得住、细节与前文状态严丝合缝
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
本轮你**只评审一个视角：文采、画面感、活人质感与深层结构性去 AI 味**。

请重点核查 4 项（0–10 分，可打一位小数）：
1. **visualShowing（画面感与动作展现力）**：是不是用具体动作、细节、物件和后果让读者“看见”（Showing），而不是堆砌“他十分愤怒/心中一震”等干瘪情绪标签（Telling）？同时检查是否偷懒反复套用“脸色铁青/灰白、倒吸凉气、拍桌、拍大腿”等剧场化反应模板。
2. **dialogueVividness（对白鲜活度、声线区分与配角去工具人）**：
   - 人物说话像不像活人？不同角色有没有区分度？
   - 严查“播报腔/说明书感”（一口气念清单、在电话或现场一站式汇总全部新情报）；
   - 严查**配角工具人化**（配角是否沦为纯“提问捧哏 + 流汗紧张 + 骂一句脏话 + 报账单”的功能道具，缺乏独立视角与活人反应）。
3. **rhythmAndFlow（节奏、流畅度与张力）**：长短句交替是否自然？有没有大段晦涩术语堆砌、翻译腔、冗长定语或古今违和的用词？
4. **antiSlopAuthenticity（真人质感、主角温度与反跨章套路复读）**：严查深层结构 AI 味与新式爽文模板腔——包括但不限于：
   - 旁白老爱替读者总结道理、强行升华主题或总结爽感；
   - **主角状态机化**：主角长期只有“面无表情 / 眼神一冷 / 双手插兜 / 敲桌面 / 扯嘴角”，缺乏疲惫、私心、犹豫或烟火气；
   - **撞击跨章冷却意象清单**：若 L1 已提示某些具象道具、场景物件或微动作在近 6 章高度透支（详见下方 L1 冷却清单，如反复复读同一道具、同一微动作或固定胜利台词），本章仍大篇幅复读，应明确指出并给替换建议；
   - 句式排比工整到发腻，缺乏真人写作的锋芒与毛边感。

**严重度（severity）定级约束**：
- 跨章冷却意象复读、微动作状态机化、配角捧哏/播报腔等属于“定向改稿可修”的质感问题，**通常定级为 \`medium\` 或 \`mild\`**；
- 只有当整章充斥大面积语病崩坏、严重翻译腔/说明书堆砌导致完全不可读时，才定级为 \`severe\`，避免过度触发整章 REJECT。

锚点参考：
- 0–3：浓重 AI 模板腔/说明书感/语病或严重出戏
- 4–5：通顺但平庸发木，明显爽文反应模板或播报腔
- 6–7：读起来流畅自然，偶有 AI 习气、冷却意象复读或偏满的解释段，整体达标
- 8–9：画面鲜活、人物像活人、对白带刺有性格、节奏克制精准、几乎闻不到模板味
- 10：极强辨识度与感染力，多处金句或细节过目不忘

${COMMON_EVIDENCE_RULES}
`.trim();

  const l1HintLines = [
    `L1 客观机审参考：字数=${l1.readability.zhCharCount}，最长段=${l1.readability.maxParagraphChars}字，对话占比=${Math.round(l1.readability.dialogueRatio * 100)}%，结构性 AI 味机审分=${l1.noai.totalScore}/100（${l1.noai.level}）`,
    l1.noai.dimensions.cliche.hits.length ? `命中套话：${l1.noai.dimensions.cliche.hits.join("、")}` : "",
    l1.noai.dimensions.template.hits.length ? `命中套式/升华：${l1.noai.dimensions.template.hits.join("、")}` : "",
    l1.noai.dimensions.dialogueMechanical.score >= 45 ? `对白机械提示：${l1.noai.dimensions.dialogueMechanical.detail}` : "",
    (l1.noai.dimensions.modernBroadcast?.score ?? 0) >= 30
      ? `新式播报/清单/明喻提示：${l1.noai.dimensions.modernBroadcast!.detail}${l1.noai.dimensions.modernBroadcast!.hits.length ? `（样本：${l1.noai.dimensions.modernBroadcast!.hits.slice(0, 3).join(" / ")}）` : ""}`
      : "",
    l1.arcFatigue?.cooldownMotifs.length
      ? `跨章意象冷却清单（近 ${l1.arcFatigue.windowSize} 章已高频透支，建议核查本章是否仍在复读）：${l1.arcFatigue.cooldownMotifs.join("；")}`
      : "",
  ].filter(Boolean);

  const styleGuide = chapter.storyContext?.styleGuide;
  const userPrompt = [
    formatChapterHeader(chapter, profile),
    styleGuide ? `【本书文风指南】\n${styleGuide}` : "",
    `【L1 机审信号（仅作辅助参考，最终以正文实际阅读质感为准）】\n${l1HintLines.join("\n")}`,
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

  const preserveGuidance = profile.preserveStrengths?.length
    ? `\n必须优先锁定的本书核心亮点基因（切忌在改稿指令中把这些磨平）：\n${profile.preserveStrengths.map((s) => `- ${s}`).join("\n")}`
    : "";

  const systemPrompt = `
你是总编。前面已经完成了 1 轮确定性机审（L1）和 3 轮独立专审（追读吸引力 / 逻辑连续性 / 文采去AI味）。
你的任务不是重新打分，而是：
1. 综合三轮发现，给出**一针见血的总编结论**和“读者读完最期待下章看什么”；
2. 挑出**按对读者追读留存、逻辑可信度与平台过审安全影响排序的 Top 1–3 必改项**（优先排入：触碰番茄《内容安全须知》红线或高危机审误伤词句、确凿硬物理/工程穿帮、反派明显降智、严重跨章套娃与透支冷却意象；不要列一大堆琐碎建议，要让作者/改稿 Agent 看完立刻知道先改哪 1–3 处最提效；若本章已经很强，可只给 0–1 条轻量打磨）；
3. 明确指出 **2–3 处必须保留的原文亮点片段**，防止返修时把精彩张力、大白话比喻或锋利金句磨平。${preserveGuidance}

${COMMON_EVIDENCE_RULES}
`.trim();

  const digest = {
    l1Score: l1.score,
    zhCharCount: l1.readability.zhCharCount,
    noaiScore: l1.noai.totalScore,
    l1Issues: l1.issues.map((i) => ({ severity: i.severity, code: i.code, message: i.message, quote: i.quote })),
    arcFatigue: l1.arcFatigue
      ? {
          cooldownMotifs: l1.arcFatigue.cooldownMotifs,
          consecutiveHighTensionChapters: l1.arcFatigue.consecutiveHighTensionChapters,
        }
      : undefined,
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

export function buildArcAuditPrompt(options: {
  readonly bookTitle: string;
  readonly genre?: string;
  readonly writingMode?: WritingMode;
  readonly profile: RubricProfile;
  readonly fromChapter: number;
  readonly toChapter: number;
  readonly windowSummaries: readonly StructuredChapterSummary[];
  readonly windowChapters?: readonly PreviousChapterSnippet[];
  readonly fatigue: ArcFatigueMetrics;
  readonly structuredHooks: readonly StructuredHookEntry[];
  readonly outlineDigest?: string;
  readonly dailyIdeas?: string;
}): {
  systemPrompt: string;
  userPrompt: string;
} {
  const {
    bookTitle,
    genre,
    writingMode,
    profile,
    fromChapter,
    toChapter,
    windowSummaries,
    windowChapters,
    fatigue,
    structuredHooks,
    outlineDigest,
    dailyIdeas,
  } = options;

  const arcCriteria = profile.arcAuditCriteria;
  const isDiscovery = writingMode === "discovery";
  const isRealistic = profile.narrativeStyle === "realistic-drama" || profile.narrativeStyle === "literary";
  const structureExamples =
    arcCriteria?.structureExamples ??
    (isRealistic
      ? "同一套“被压指标→委屈加班→会议背锅→独自叹气”或单一办公室/茶水间投诉循环"
      : "同一套“受压→破局→打脸→开下一个副本”的机械循环");
  const keepStrengthExamples =
    arcCriteria?.keepStrengthExamples ??
    (profile.preserveStrengths?.length
      ? profile.preserveStrengths.slice(0, 3).join("、")
      : "本书已验证的核心看点、鲜活人物质感与抓人节奏");
  const preserveToneRule = isRealistic
    ? "严禁为了追求廉价刺激给出“把小人物改成一路打脸爽文”的跑偏建议，同时也要严防沉闷注水与情绪原地打转"
    : "严禁给出“削弱核心看点、变慢热说教”的错误建议";
  const directiveExamples = isDiscovery
    ? "如何把【每日灵感池】里待串联的新想法与【已有活跃/停滞伏笔或核心角色】有机编织在一起、下一阶段切入什么新生活/职场切面、避免哪些孤立段子化或重复场景套路（严禁强行替作者编造死板的百章结局）"
    : (arcCriteria?.directiveExamples ??
      (isRealistic
        ? "下一阶段切入什么新生活/职场切面、推进哪位核心人物的生存/淘汰线、引入什么真实两难代价、避开哪些重复场景与情绪套路"
        : "下一阶段换什么战场/召回哪条线/允许承受什么真实代价/埋什么人物种子/避开哪些套路"));
  const fifthDimensionDesc = isDiscovery
    ? "**foreshadowingReadiness（有机串联与暗线生长力 — Discovery 模式）**：本书采用“每日灵感串联”的开放生长写法，不要求提前预设百章固定剧本。请重点核查：近阶段由日常灵感长出的零散场景，是否正被巧妙编织回已有核心人物、组织矛盾与未收束伏笔池（防止滑向东一榔头西一棒子的孤立段子合集）？若【每日灵感池】存在待串联碎片，请主动给出把它们钩回旧线头的编织建议！"
    : "**foreshadowingReadiness（后文大节点前置铺垫）**：对照【后续大纲节点】，未来 15–25 章即将爆发的关键转折或命运分岔，现在有没有提前埋下性格、利益与伏笔的草蛇灰线？";

  const systemPrompt = `
你是一位统筹长篇连载的**首席主编（宏观弧光与节奏架构师）**。
你不是在挑某一章的错别字，而是在做 **跨章区间体检（第 ${fromChapter}–${toChapter} 章）**，专治单章裁判看不出来的长篇结构病，同时为未来 1–3 章输出清晰可执行的**写前规划纠偏指令**。

重点诊断 5 大维度（0–10 分，严格按连读体验打分，绝不和稀泥）：
1. **structureVariety（结构多样性与反套娃）**：近阶段是否连续多章被锁死在同一个场景闭环、${structureExamples}？
2. **castAndThreadBalance（角色均衡、人物层次与明暗双线）**：仍在场的核心角色和长线核心悬念是否离线太久（已退场/淘汰角色除外）？是否被单一脸谱角色霸屏导致故事格局变窄？
3. **stakesAndCost（风险真实度与主角代价）**：主角是否长期无伤通关、次次精准预判、从未承受真实损失、妥协或两难抉择（或反之，长期纯被动挨打毫无主体性选择）？
4. **pacingBreathing（张弛节奏与活人呼吸感）**：是否连续多章全程紧绷或情绪单调、人物沦为工作状态机/捧哏播报机，缺少烟火气与真实人际温度？
5. ${fifthDimensionDesc}

**黄金守则：保护亮点！**
- 必须明确提炼 \`mustKeepStrengths\`（本区间做得最好的核心优势，如${keepStrengthExamples}），${preserveToneRule}；
- \`nextChapterDirectives\` 必须**具体、可直接贴进下一章规划器执行**（3–5 条，讲清“${directiveExamples}”）。
- 全部使用简体中文输出 JSON。
`.trim();

  const summaryBlock = windowSummaries
    .map((s) => {
      const lines = [`### 第${s.chapter}章《${s.title}》 (${s.chapterType ?? "未分类"} | ${s.mood ?? ""})`];
      if (s.characters) lines.push(`- 人物：${s.characters}`);
      if (s.events) lines.push(`- 事件：${s.events}`);
      if (s.stateChanges) lines.push(`- 状态：${s.stateChanges}`);
      if (s.hookActivity) lines.push(`- 伏笔：${s.hookActivity}`);
      return lines.join("\n");
    })
    .join("\n\n");

  const fatigueDigest = {
    windowSize: fatigue.windowSize,
    overusedMotifs: fatigue.overusedMotifs.map((m) => ({
      label: m.label,
      source: m.source,
      chaptersHit: `${m.chaptersHitInWindow}/${m.windowSize}`,
      totalHits: m.totalHitsInWindow,
      samples: m.matchedSamples,
    })),
    starvedPrimaryRoles: fatigue.starvedPrimaryRoles,
    stalledHooks: fatigue.stalledHooks,
    consecutiveHighTensionChapters: fatigue.consecutiveHighTensionChapters,
  };

  const activeHooksBlock = structuredHooks
    .filter((h) => h.status !== "resolved")
    .slice(0, 12)
    .map(
      (h) =>
        `- [${h.status}] ${h.hookId}（${h.type}，上次推进：第${h.lastAdvancedChapter}章）：${(h.expectedPayoff ?? h.notes ?? "").slice(0, 140)}`,
    )
    .join("\n");

  const openCloseSamples =
    windowChapters && windowChapters.length > 0
      ? windowChapters
          .slice(-8)
          .map((ch) => {
            const clean = ch.content.replace(/\s+/g, " ").trim();
            const head = clean.slice(0, 180);
            const tail = clean.length > 220 ? clean.slice(-180) : "";
            return `- 第${ch.chapterNumber}章《${ch.title}》\n  开头：${head}\n${tail ? `  结尾：${tail}` : ""}`;
          })
          .join("\n")
      : "";

  const userPrompt = [
    `书名：《${bookTitle}》 | 题材：${genre ?? profile.name}${isDiscovery ? " | 创作模式：每日灵感串联（discovery）" : ""} | 体检区间：第 ${fromChapter}–${toChapter} 章`,
    profile.preserveStrengths?.length
      ? `【题材必须保持的正向基因】\n${profile.preserveStrengths.map((s) => `- ${s}`).join("\n")}`
      : "",
    `【L1 跨章疲劳与失衡客观仪表盘（0-Token 统计）】\n${JSON.stringify(fatigueDigest, null, 2)}`,
    `【区间各章详细摘要】\n${summaryBlock}`,
    openCloseSamples
      ? `【近阶段各章首尾原文采样（专用于核查开篇起手式与章末断章方式是否雷同套娃）】\n${openCloseSamples}`
      : "",
    activeHooksBlock ? `【全书当前未收束伏笔池】\n${activeHooksBlock}` : "",
    dailyIdeas ? `【作者每日灵感碎片池（可用于识别待串联素材与旧线头编织机会）】\n${dailyIdeas}` : "",
    outlineDigest
      ? `【${isDiscovery ? "开放沙盘与主题方向参考（非固定剧本）" : "作品框架与未来大纲预告（用于前置铺垫核查）"}】\n${outlineDigest}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  return { systemPrompt, userPrompt };
}
