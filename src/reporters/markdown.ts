import type {
  ArcEvaluationResult,
  BlindCompareResult,
  BookEvaluationResult,
  ChapterEvaluationResult,
  EvidenceIssue,
} from "../types.js";

function severityBadge(sev: string): string {
  if (sev === "severe") return "🔴 严重";
  if (sev === "medium") return "🟠 中度";
  return "🟡 轻微";
}

function verdictBadge(status: string): string {
  if (status === "PASS") return "✅ PASS（放行）";
  if (status === "REVISE") return "⚠️ REVISE（建议修改后复诊）";
  return "❌ REJECT（存在硬伤，建议重写）";
}

function verifiedTag(v?: boolean): string {
  if (v === undefined) return "";
  return v ? " `[原文核实✓]`" : " `[引用未命中原文!]`";
}

function renderEvidenceIssues(issues: readonly EvidenceIssue[]): string[] {
  if (issues.length === 0) return ["- 无明显扣分项。"];
  const lines: string[] = [];
  for (const item of issues) {
    lines.push(`- **${severityBadge(item.severity)} · ${item.title}**${verifiedTag(item.quoteVerified)}`);
    lines.push(`  - 原文引用：「${item.quote}」`);
    if (item.contextQuote) {
      lines.push(`  - 前情/设定对照：「${item.contextQuote}」${verifiedTag(item.contextQuoteVerified)}`);
    }
    lines.push(`  - 问题分析：${item.explanation}`);
    lines.push(`  - 修改建议：${item.fixSuggestion}`);
  }
  return lines;
}

export function formatChapterHeading(bookTitle: string | undefined, chapterNumber: number | undefined, chapterTitle: string): string {
  const cleanTitle = chapterTitle.trim();
  const hasPrefix = /^第\s*\d+\s*章/.test(cleanTitle);
  const chPart = hasPrefix || !chapterNumber ? cleanTitle : `第${chapterNumber}章 ${cleanTitle}`;
  return `${bookTitle ? `《${bookTitle}》` : ""}${chPart}`;
}

export function renderChapterMarkdown(result: ChapterEvaluationResult): string {
  const { chapter, l1, l2, verdict } = result;
  const chHeading = formatChapterHeading(chapter.bookTitle, chapter.chapterNumber, chapter.chapterTitle);

  const lines: string[] = [
    `# 单章质量验收报告 — ${chHeading}`,
    "",
    `- **Run ID**: \`${result.runId}\``,
    `- **评测时间**: ${result.createdAt}`,
    `- **模式 / 题材档位**: \`${result.mode}\` / \`${result.profileId}\`（${result.profileName}）`,
    `- **验收结论**: **${verdictBadge(verdict.status)}**（综合分：**${verdict.overallScore} / 10**，退出码 \`${verdict.exitCode}\`）`,
    `- **问题统计**: 严重 ${verdict.severeIssueCount} / 中度 ${verdict.mediumIssueCount} / 轻微 ${verdict.mildIssueCount}`,
    "",
    "## 一、四维得分总览",
    "",
    "| 维度 | 得分 | 说明 |",
    "| --- | ---: | --- |",
    `| 综合加权总分 | **${verdict.overallScore}** | ${verdict.reasons.join("；")} |`,
    `| 读者追读吸引力 | ${verdict.dimensions.retention ?? "-"} | 开篇 Hook / 中段推进 / 爽点波峰 / 章末断章 |`,
    `| 逻辑与连续性 | ${verdict.dimensions.logic ?? "-"} | 因果闭环 / 动机 / 跨章设定状态 / 智商在线 |`,
    `| 文采与去 AI 味 | ${verdict.dimensions.prose ?? "-"} | 画面感 / 对白鲜活度 / 节奏 / 深层真人质感 |`,
    `| L1 确定性机审 | ${verdict.dimensions.craftL1} | 字数 ${l1.readability.zhCharCount} / AI味 ${l1.noai.totalScore}(${l1.noai.level}) / 跨章复读 ${(l1.repetition.crossRepeatRatio * 100).toFixed(1)}% |`,
    "",
  ];

  if (l2) {
    lines.push(
      "## 二、总编裁决与最小改稿单",
      "",
      `> ${l2.editorial.summary}`,
      "",
      `- **读者对下章核心期待**：${l2.editorial.readerExpectationNextChapter}`,
      `- **证据引用核实率**：${l2.evidenceStats.verifiedCitations}/${l2.evidenceStats.totalCitations}（${(l2.evidenceStats.verificationRate * 100).toFixed(0)}%）`,
      "",
      "### Top 必改项（按对读者留存影响排序）",
      "",
    );

    if (l2.editorial.topFixes.length === 0) {
      lines.push("- 无必须阻塞修改项。");
    } else {
      for (const fix of [...l2.editorial.topFixes].sort((a, b) => a.priority - b.priority)) {
        lines.push(
          `${fix.priority}. **${severityBadge(fix.severity)} [${fix.dimension}] ${fix.title}**${verifiedTag(fix.quoteVerified)}`,
        );
        lines.push(`   - 原文：「${fix.quote}」`);
        lines.push(`   - 改稿指令：${fix.action}`);
      }
    }

    lines.push("", "### 改稿必须保留的亮点（切勿磨平）", "");
    if (l2.editorial.preserveHighlights.length === 0) {
      lines.push("- 无额外标注。");
    } else {
      for (const hl of l2.editorial.preserveHighlights) {
        lines.push(`- 「${hl.quote}」${verifiedTag(hl.quoteVerified)} — ${hl.reason}`);
      }
    }
    lines.push("");
  }

  lines.push(
    "## 三、L1 确定性代码机审（0 Token）",
    "",
    "| 指标 | 数值 |",
    "| --- | --- |",
    `| 正文字数 | ${l1.readability.zhCharCount} 字（${l1.readability.paragraphCount} 段 / ${l1.readability.sentenceCount} 句） |`,
    `| 段落节奏 | 均段长 ${l1.readability.avgParagraphChars} 字，最长段 ${l1.readability.maxParagraphChars} 字，超长段 ${l1.readability.longParagraphCount} 段（${(l1.readability.longParagraphRatio * 100).toFixed(1)}%） |`,
    `| 对话占比 | ${(l1.readability.dialogueRatio * 100).toFixed(1)}% |`,
    `| 开篇信号 / 结尾闭合 | 开篇强信号=${l1.readability.openingHasSignal ? "是" : "否"}，安全闭合套路=${l1.readability.endingLooksClosed ? "是(警告)" : "否"} |`,
    `| 结构性 AI 味 | **${l1.noai.totalScore} / 100（${l1.noai.level}）** |`,
    `| 复读注水检测 | 章内 8-gram ${(l1.repetition.intraRepeatRatio * 100).toFixed(1)}%，跨章 8-gram ${(l1.repetition.crossRepeatRatio * 100).toFixed(1)}%，最高段间相似度 ${l1.repetition.maxParagraphBigramJaccard} |`,
    `| 硬规则扫描 | 占位符 ${l1.rules.placeholderHits.length} 处，禁词泄漏 ${l1.rules.forbiddenHits.length} 处，截断=${l1.rules.truncatedEnding ? "是" : "否"} |`,
    ...(l1.arcFatigue
      ? [
          `| 跨章疲劳信号 | 窗口 ${l1.arcFatigue.windowSize} 章，冷却意象 ${l1.arcFatigue.cooldownMotifs.length} 项，核心角色离线告警 ${l1.arcFatigue.starvedPrimaryRoles.length} 人，活跃伏笔停滞 ${l1.arcFatigue.stalledHooks.length} 条，连绷 ${l1.arcFatigue.consecutiveHighTensionChapters} 章 |`,
        ]
      : []),
    "",
    "### L1 检出问题",
    "",
  );

  if (l1.issues.length === 0) {
    lines.push("- L1 确定性检查未发现异常。");
  } else {
    for (const iss of l1.issues) {
      lines.push(`- **${severityBadge(iss.severity)} \`${iss.code}\`**：${iss.message}`);
      if (iss.quote) lines.push(`  - 命中证据：「${iss.quote}」`);
      if (iss.suggestion) lines.push(`  - 建议：${iss.suggestion}`);
    }
  }
  lines.push("");

  if (l2) {
    lines.push(
      "## 四、L2 分 Pass 深度专审明细",
      "",
      `### Pass 1 · 读者追读吸引力（综合 ${l2.retention.scores.overall}）`,
      `- 分项：开篇 Hook **${l2.retention.scores.openingHook}** ｜ 中段推进 **${l2.retention.scores.midProgression}** ｜ 爽点波峰 **${l2.retention.scores.climaxAndPayoff}** ｜ 章末断章 **${l2.retention.scores.cliffhanger}**${l2.retention.scores.freshnessAndVariation !== undefined ? ` ｜ 跨章新鲜度 **${l2.retention.scores.freshnessAndVariation}**` : ""}`,
      `- 总评：${l2.retention.summary}`,
      `- 抓人亮点：${l2.retention.strengths.join("；") || "无"}`,
      "",
      "**潜在劝退风险**：",
      ...renderEvidenceIssues(l2.retention.dropOffRisks),
      "",
      `### Pass 2 · 逻辑与长篇连续性（综合 ${l2.logic.scores.overall}）`,
      `- 分项：章内因果 **${l2.logic.scores.causality}** ｜ 人物动机 **${l2.logic.scores.characterMotivation}** ｜ 跨章设定 **${l2.logic.scores.worldAndContinuity}** ｜ 智商在线 **${l2.logic.scores.intelligenceConsistency}**`,
      `- 总评：${l2.logic.summary}`,
      `- 已核对成立事实：${l2.logic.verifiedFactsChecked.join("；") || "无"}`,
      "",
      "**逻辑与连续性问题**：",
      ...renderEvidenceIssues(l2.logic.issues),
      "",
      `### Pass 3 · 文采与深层去 AI 味（综合 ${l2.prose.scores.overall}）`,
      `- 分项：画面展现 **${l2.prose.scores.visualShowing}** ｜ 对白鲜活 **${l2.prose.scores.dialogueVividness}** ｜ 节奏流畅 **${l2.prose.scores.rhythmAndFlow}** ｜ 真人质感 **${l2.prose.scores.antiSlopAuthenticity}**`,
      `- 文风标签：${l2.prose.styleTags.map((t) => `\`${t}\``).join(" ")}`,
      `- 总评：${l2.prose.summary}`,
      `- 出彩句子：${l2.prose.standoutLines.map((s) => `「${s}」`).join(" / ") || "无"}`,
      "",
      "**文笔与深层 AI 味问题**：",
      ...renderEvidenceIssues(l2.prose.issues),
      "",
      "## 五、裁判耗时与 Token 统计",
      "",
      `- 总 Token：${l2.totalUsage.totalTokens}（Prompt ${l2.totalUsage.promptTokens} / Completion ${l2.totalUsage.completionTokens}）`,
      `- 总耗时：${(l2.totalUsage.durationMs / 1000).toFixed(1)}s`,
    );
  }

  return lines.join("\n") + "\n";
}

export function renderChapterReviseBriefMarkdown(result: ChapterEvaluationResult): string {
  const { chapter, l1, l2, verdict } = result;
  const chHeading = formatChapterHeading(chapter.bookTitle, chapter.chapterNumber, chapter.chapterTitle);
  const wordRange =
    chapter.wordCountMin && chapter.wordCountMax
      ? `${chapter.wordCountMin}–${chapter.wordCountMax} 字`
      : chapter.wordCountTarget
        ? `目标 ${chapter.wordCountTarget} 字`
        : "按题材默认字数窗";

  const lines: string[] = [
    `# 改稿任务单 — ${chHeading}`,
    "",
    `- **来源 Run ID**: \`${result.runId}\`（${result.createdAt}）`,
    `- **门禁结论**: **${verdict.status}**（综合分 **${verdict.overallScore}/10** ｜ 追读 ${verdict.dimensions.retention ?? "-"} ｜ 逻辑 ${verdict.dimensions.logic ?? "-"} ｜ 文采 ${verdict.dimensions.prose ?? "-"} ｜ L1 ${verdict.dimensions.craftL1}）`,
    `- **当前字数**: ${l1.readability.zhCharCount} 字（要求：${wordRange}；结构性 AI 味：${l1.noai.totalScore}/100 ${l1.noai.level}）`,
    `- **门禁判定依据**: ${verdict.reasons.join("；")}`,
    "",
  ];

  if (l2) {
    lines.push("## 一、总编核心诊断", "", l2.editorial.summary, "");
    lines.push("## 二、最高优先级必改项（严格按顺序修改）", "");
    if (l2.editorial.topFixes.length === 0) {
      lines.push("- 无必须阻塞修改项。");
    } else {
      for (const fix of [...l2.editorial.topFixes].sort((a, b) => a.priority - b.priority)) {
        lines.push(`${fix.priority}. **${severityBadge(fix.severity)} [${fix.dimension}] ${fix.title}**`);
        lines.push(`   - 定位原文：「${fix.quote}」`);
        lines.push(`   - 具体改法：${fix.action}`);
      }
    }
    lines.push("");
  }

  const hardL1Issues = l1.issues.filter((i) => i.severity === "severe" || i.severity === "medium");
  if (hardL1Issues.length > 0) {
    lines.push("## 三、L1 硬门禁必须满足项", "");
    for (const iss of hardL1Issues) {
      lines.push(`- **${severityBadge(iss.severity)} \`${iss.code}\`**：${iss.message}`);
      if (iss.quote) lines.push(`  - 命中：「${iss.quote}」`);
      if (iss.suggestion) lines.push(`  - 要求：${iss.suggestion}`);
    }
    lines.push("");
  }

  const fatigueIssues = l1.issues.filter((i) => i.category === "fatigue");
  if (fatigueIssues.length > 0 && l1.arcFatigue?.cooldownMotifs.length) {
    lines.push(
      "## 三·补、跨章冷却意象替换提示",
      "",
      `- 近 ${l1.arcFatigue.windowSize} 章已高频透支，改稿时请顺手替换本章重复出现的：${l1.arcFatigue.cooldownMotifs.slice(0, 6).join("；")}`,
      "",
    );
  }

  if (l2 && l2.editorial.preserveHighlights.length > 0) {
    lines.push("## 四、改稿红线：必须原味保留的亮点（禁止磨平或删改）", "");
    for (const hl of l2.editorial.preserveHighlights) {
      lines.push(`- 「${hl.quote}」 — ${hl.reason}`);
    }
    lines.push("");
  }

  if (l2) {
    lines.push("## 五、章末需承接的读者期待", "", l2.editorial.readerExpectationNextChapter, "");
  }

  return lines.join("\n") + "\n";
}

export function renderCompareMarkdown(result: BlindCompareResult): string {
  const [r1, r2] = result.rounds;
  const lines: string[] = [
    `# 改稿前后双盲对比报告`,
    "",
    `- **Run ID**: \`${result.runId}\``,
    `- **V1（旧版）**: ${result.v1Label}`,
    `- **V2（新版）**: ${result.v2Label}`,
    `- **题材档位**: \`${result.profileId}\``,
    `- **最终结论**: **${result.finalWinner}**（双序一致=${result.consistentAcrossOrders ? "是" : "否"}）`,
    `- **总结**: ${result.summary}`,
    "",
    "## 一、L1 客观指标对比",
    "",
    "| 指标 | V1（旧版） | V2（新版） |",
    "| --- | ---: | ---: |",
    `| L1 机审分 | ${result.v1L1.score} | ${result.v2L1.score} |`,
    `| 正文字数 | ${result.v1L1.readability.zhCharCount} | ${result.v2L1.readability.zhCharCount} |`,
    `| 结构性 AI 味 (越低越好) | ${result.v1L1.noai.totalScore} (${result.v1L1.noai.level}) | ${result.v2L1.noai.totalScore} (${result.v2L1.noai.level}) |`,
    `| 段落墙数量 | ${result.v1L1.readability.longParagraphCount} | ${result.v2L1.readability.longParagraphCount} |`,
    `| 对话占比 | ${(result.v1L1.readability.dialogueRatio * 100).toFixed(1)}% | ${(result.v2L1.readability.dialogueRatio * 100).toFixed(1)}% |`,
    "",
    "## 二、正反双序盲评明细",
    "",
    "| 轮次 | 匿名排序 | 综合胜者 | 追读胜者 | 逻辑胜者 | 文采胜者 |",
    "| --- | --- | --- | --- | --- | --- |",
    `| Round 1 | A=V1, B=V2 | **${r1.winnerVersion}** | ${r1.retentionWinner} | ${r1.logicWinner} | ${r1.proseWinner} |`,
    `| Round 2 | A=V2, B=V1 | **${r2.winnerVersion}** | ${r2.retentionWinner} | ${r2.logicWinner} | ${r2.proseWinner} |`,
    "",
    `### Round 1 评语（A=V1, B=V2）`,
    `> ${r1.reasoning}`,
    `- V1 优势：${r1.v1Strengths.join("；") || "无"}`,
    `- V2 优势：${r1.v2Strengths.join("；") || "无"}`,
    "",
    `### Round 2 评语（A=V2, B=V1）`,
    `> ${r2.reasoning}`,
    `- V1 优势：${r2.v1Strengths.join("；") || "无"}`,
    `- V2 优势：${r2.v2Strengths.join("；") || "无"}`,
    "",
    `- **总 Token**: ${result.totalUsage.totalTokens}，总耗时 ${(result.totalUsage.durationMs / 1000).toFixed(1)}s`,
  ];
  return lines.join("\n") + "\n";
}

export function renderBookMarkdown(result: BookEvaluationResult): string {
  const lines: string[] = [
    `# 整书区间质量体检报告 — 《${result.bookTitle}》`,
    "",
    `- **Run ID**: \`${result.runId}\``,
    `- **模式 / 档位**: \`${result.mode}\` / \`${result.profileId}\``,
    `- **评测章数**: ${result.chapterCount} 章（✅ PASS ${result.passCount} / ⚠️ REVISE ${result.reviseCount} / ❌ REJECT ${result.rejectCount}）`,
    `- **均值总览**: 综合 **${result.averages.overall}** ｜ 追读 ${result.averages.retention ?? "-"} ｜ 逻辑 ${result.averages.logic ?? "-"} ｜ 文采 ${result.averages.prose ?? "-"} ｜ L1 ${result.averages.craftL1} ｜ AI味 ${result.averages.noaiScore} ｜ 均字数 ${result.averages.zhCharCount}`,
    "",
    "## 一、逐章得分与状态表",
    "",
    "| 章号 | 标题 | 字数 | AI味 | 追读 | 逻辑 | 文采 | L1 | 总分 | 状态 |",
    "| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  ];

  for (const ch of result.chapters) {
    lines.push(
      `| ${ch.chapter.chapterNumber ?? "-"} | ${ch.chapter.chapterTitle} | ${ch.l1.readability.zhCharCount} | ${ch.l1.noai.totalScore} | ${ch.verdict.dimensions.retention ?? "-"} | ${ch.verdict.dimensions.logic ?? "-"} | ${ch.verdict.dimensions.prose ?? "-"} | ${ch.l1.score} | **${ch.verdict.overallScore}** | ${ch.verdict.status} |`,
    );
  }

  lines.push("", "## 二、全书高频通病 Top 榜", "");
  if (result.topRecurringIssues.length === 0) {
    lines.push("- 未检出跨章重复通病。");
  } else {
    for (const item of result.topRecurringIssues) {
      lines.push(`- **${item.label}** — 出现 ${item.count} 章（第 ${item.chapters.join("、")} 章）`);
    }
  }

  if (result.arcAudit) {
    lines.push("", "---", "", renderArcMarkdown(result.arcAudit).trim());
  }

  return lines.join("\n") + "\n";
}

export function renderArcMarkdown(result: ArcEvaluationResult): string {
  const { fatigue, audit } = result;
  const lines: string[] = [
    `# 区间弧光健康体检报告 — 《${result.bookTitle}》（第 ${result.fromChapter}–${result.toChapter} 章）`,
    "",
    `- **Run ID**: \`${result.runId}\``,
    `- **评测时间**: ${result.createdAt}`,
    `- **模式 / 档位**: \`${result.mode}\` / \`${result.profileId}\` ｜ 体检窗口：最近 ${result.windowSize} 章`,
    "",
  ];

  if (audit) {
    lines.push(
      "## 一、区间弧光五维得分与总编结论",
      "",
      `> ${audit.summary}`,
      "",
      "| 维度 | 得分 | 说明 |",
      "| --- | ---: | --- |",
      `| 区间综合健康度 | **${audit.scores.overall}** | 跨章连读体验总评 |`,
      `| 结构多样性与反套娃 | ${audit.scores.structureVariety} | 场景/冲突/破局/爽点分镜是否重复套娃 |`,
      `| 角色均衡与多线咬合 | ${audit.scores.castAndThreadBalance} | 核心角色出场、反派层次与明暗双线平衡 |`,
      `| 风险代价与博弈厚度 | ${audit.scores.stakesAndCost} | 主角是否承担真实代价/两难，而非无伤通关 |`,
      `| 张弛节奏与活人呼吸感 | ${audit.scores.pacingBreathing} | 高紧绷与烟火气/人物温度的平衡 |`,
      `| 后文大节点前置铺垫 | ${audit.scores.foreshadowingReadiness} | 对照后续大纲是否提前埋下草蛇灰线 |`,
      "",
      "### 必须保持的核心亮点",
      "",
      ...(audit.mustKeepStrengths.length > 0
        ? audit.mustKeepStrengths.map((s) => `- ★ ${s}`)
        : ["- 无额外标注。"]),
      "",
      "### 跨章宏观病灶清单",
      "",
    );
    if (audit.macroIssues.length === 0) {
      lines.push("- 本区间未检出明显宏观结构问题。");
    } else {
      for (const iss of audit.macroIssues) {
        const chapLabel = iss.affectedChapters.length ? `（涉及第 ${iss.affectedChapters.join("、")} 章）` : "";
        lines.push(`- **${severityBadge(iss.severity)} [${iss.category}] ${iss.title}**${chapLabel}`);
        lines.push(`  - 诊断：${iss.detail}`);
        lines.push(`  - 写前纠偏：${iss.steeringAction}`);
      }
    }
    lines.push("");
  }

  lines.push(
    "## 二、L1 跨章疲劳与失衡仪表盘（0 Token）",
    "",
    `- **连续高紧绷无缓冲章数**：${fatigue.consecutiveHighTensionChapters} 章`,
    "",
    "### 高频透支意象 / 道具 / 微动作",
    "",
  );
  if (fatigue.overusedMotifs.length === 0) {
    lines.push("- 近阶段未检测到高频意象透支。");
  } else {
    for (const m of fatigue.overusedMotifs) {
      lines.push(
        `- **${m.label}**（\`${m.source}\`，近 ${m.windowSize} 章命中 **${m.chaptersHitInWindow} 章** / 共 ${m.totalHitsInWindow} 次，样本：${m.matchedSamples.join("、")}）— ${m.cooldownAdvice}`,
      );
    }
  }

  lines.push("", "### 核心主要角色离线告警", "");
  if (fatigue.starvedPrimaryRoles.length === 0) {
    lines.push("- 所有主要角色均在近期保持活跃。");
  } else {
    for (const r of fatigue.starvedPrimaryRoles) {
      lines.push(
        `- **${r.name}**：连续离线 **${r.chaptersSinceLastSeen} 章**（上次正式出场：${r.lastSeenChapter ? `第 ${r.lastSeenChapter} 章` : "尚未出场"}）`,
      );
    }
  }

  lines.push("", "### 活跃主线伏笔停滞告警", "");
  if (fatigue.stalledHooks.length === 0) {
    lines.push("- 所有活跃伏笔近期均有推进。");
  } else {
    for (const h of fatigue.stalledHooks) {
      lines.push(
        `- **\`${h.hookId}\`**（${h.type}，\`${h.status}\`）：已停滞 **${h.chaptersStalled} 章**（上次推进：第 ${h.lastAdvancedChapter} 章）`,
      );
    }
  }

  lines.push("", "## 三、下阶段写前规划纠偏单（已同步 `arc-steering-latest.md`）", "", "```markdown", result.steeringBrief.trim(), "```");

  if (result.usage) {
    lines.push(
      "",
      `- **Arc Audit 消耗**：Token ${result.usage.totalTokens}（Prompt ${result.usage.promptTokens} / Completion ${result.usage.completionTokens}），耗时 ${(result.usage.durationMs / 1000).toFixed(1)}s`,
    );
  }

  return lines.join("\n") + "\n";
}
