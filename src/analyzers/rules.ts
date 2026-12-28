import type { L1Issue, NoAiLexicon, RulesMetrics } from "../types.js";

const PLACEHOLDER_RE = /(\[待补充\]|【待补】|\bTODO\b|\bTBD\b|XXX|此处省略|第X章|占位符)/g;

const EXTERNAL_LINK_OR_AD_RE =
  /(https?:\/\/[^\s"'<>）)]+|www\.[a-z0-9-]+(?:\.[a-z]{2,})+|(?:加微信|微信号|QQ群|扫码关注|点击下方链接|公众号搜索)[^\n，。！？]{0,16})/gi;

const PLATFORM_SAFETY_RISK_RULES: ReadonlyArray<{
  readonly regex: RegExp;
  readonly label: string;
  readonly suggestion: string;
}> = [
  {
    regex: /插死/g,
    label: "插死",
    suggestion: "易触发平台低俗词库误伤，建议改为“按牢卡紧”“死死抵住”或“严丝合缝卡紧”。",
  },
  {
    regex: /暗病/g,
    label: "暗病",
    suggestion: "易与医疗敏感词撞车，建议改为“隐患”“顽疾”或“底层缺陷”。",
  },
  {
    regex: /(?:像受惊的蛇[^。！？\n]{0,20}(?:抬头|捅向)|笔直捅向[^。！？\n]{0,16}红得发紫)/g,
    label: "低俗歧义曲线/捅刺比喻",
    suggestion: "易触发平台低俗机审误伤，建议改为清晰的工程/物理表述（如“骤然拉升，直逼物理上限红线”）。",
  },
];

const VALID_ENDING_PUNCT_RE = /[。！？!?”’」』》）)\u2026…]$/;

export function analyzeRules(
  content: string,
  lexicon: NoAiLexicon,
  extraForbiddenTerms: readonly string[] = [],
  options?: { readonly disableDefaultForbiddenTerms?: boolean },
): { metrics: RulesMetrics; issues: L1Issue[] } {
  const issues: L1Issue[] = [];
  const trimmed = content.trim();

  const placeholderHits = Array.from(new Set(trimmed.match(PLACEHOLDER_RE) ?? []));
  const externalLinkHits = Array.from(new Set(trimmed.match(EXTERNAL_LINK_OR_AD_RE) ?? []));

  const baseTerms = options?.disableDefaultForbiddenTerms ? [] : lexicon.defaultForbiddenTerms;
  const terms = Array.from(new Set([...baseTerms, ...extraForbiddenTerms]));
  const forbiddenHits: string[] = [];
  for (const term of terms) {
    if (!term) continue;
    // Skip placeholder terms already captured above
    if (/^(TODO|TBD|\[待补充\]|【待补】)$/.test(term)) continue;
    const isAscii = /^[A-Za-z0-9._-]+$/.test(term);
    const matched = isAscii
      ? new RegExp(`(?<![A-Za-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9])`, "i").test(trimmed)
      : trimmed.includes(term);
    if (matched) {
      forbiddenHits.push(term);
    }
  }

  const platformSafetyHits: string[] = [];
  for (const rule of PLATFORM_SAFETY_RISK_RULES) {
    const matches = trimmed.match(rule.regex);
    if (matches && matches.length > 0) {
      const sample = matches[0]!;
      platformSafetyHits.push(sample);
      issues.push({
        code: "platform_safety_risk_phrase",
        category: "rules",
        severity: "medium",
        message: `命中番茄平台机审高频误伤风险表达（${rule.label}）：${sample}`,
        quote: sample,
        suggestion: rule.suggestion,
      });
    }
  }

  const truncatedEnding = trimmed.length > 0 && !VALID_ENDING_PUNCT_RE.test(trimmed);
  const paragraphs = trimmed
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const unsegmentedContent = trimmed.length >= 800 && paragraphs.length <= 1;

  const metrics: RulesMetrics = {
    forbiddenHits,
    placeholderHits,
    truncatedEnding,
    externalLinkHits,
    platformSafetyHits,
    unsegmentedContent,
  };

  if (placeholderHits.length > 0) {
    issues.push({
      code: "placeholder_leak",
      category: "rules",
      severity: "severe",
      message: `正文残留占位符/未完成标记：${placeholderHits.join("、")}`,
      quote: placeholderHits[0],
      suggestion: "清理并补全所有未写完的占位标记后再验收。",
    });
  }

  if (externalLinkHits.length > 0) {
    issues.push({
      code: "external_link_or_ad",
      category: "rules",
      severity: "severe",
      message: `正文包含疑似外链或广告引流信息（违反番茄《内容安全须知》）：${externalLinkHits.slice(0, 3).join("、")}`,
      quote: externalLinkHits[0],
      suggestion: "彻底删除正文中的网址链接、联系方式与广告引流词句。",
    });
  }

  if (unsegmentedContent) {
    issues.push({
      code: "unsegmented_content",
      category: "rules",
      severity: "severe",
      message: "超过 800 字的正文未分段，存在触发番茄《内容安全须知》格式驳回风险",
      quote: trimmed.slice(0, 40),
      suggestion: "按动作、对白与视角切换切分为清晰短段落。",
    });
  }

  if (forbiddenHits.length > 0) {
    issues.push({
      code: "forbidden_term_leak",
      category: "rules",
      severity: "severe",
      message: `命中禁词/未脱敏现实专名：${forbiddenHits.join("、")}`,
      quote: forbiddenHits.slice(0, 5).join(" / "),
      suggestion: "按书规替换为世界观内虚构实体或脱敏称谓。",
    });
  }

  if (truncatedEnding) {
    issues.push({
      code: "truncated_ending",
      category: "rules",
      severity: "severe",
      message: "章节末尾未以正常终止标点收束，疑似生成截断",
      quote: trimmed.slice(-40),
      suggestion: "检查末段是否被截断并补全完整结尾与断章钩子。",
    });
  }

  return { metrics, issues };
}
