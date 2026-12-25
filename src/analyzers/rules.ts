import type { L1Issue, NoAiLexicon, RulesMetrics } from "../types.js";

const PLACEHOLDER_RE = /(\[待补充\]|【待补】|\bTODO\b|\bTBD\b|XXX|此处省略|第X章|占位符)/g;

const VALID_ENDING_PUNCT_RE = /[。！？!?”’」』》）)\u2026…]$/;

export function analyzeRules(
  content: string,
  lexicon: NoAiLexicon,
  extraForbiddenTerms: readonly string[] = [],
): { metrics: RulesMetrics; issues: L1Issue[] } {
  const issues: L1Issue[] = [];
  const trimmed = content.trim();

  const placeholderHits = Array.from(new Set(trimmed.match(PLACEHOLDER_RE) ?? []));

  const terms = Array.from(new Set([...lexicon.defaultForbiddenTerms, ...extraForbiddenTerms]));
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

  const truncatedEnding = trimmed.length > 0 && !VALID_ENDING_PUNCT_RE.test(trimmed);

  const metrics: RulesMetrics = {
    forbiddenHits,
    placeholderHits,
    truncatedEnding,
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
