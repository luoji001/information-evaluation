import { resolveEffectiveFatigueLexicon } from "../config/loader.js";
import type {
  ArcFatigueMetrics,
  ArcThresholds,
  FatigueLexicon,
  HookStallItem,
  L1Issue,
  LoadedChapter,
  MotifFatigueEntry,
  PreviousChapterSnippet,
  RoleRoster,
  RoleStarvationItem,
  RubricProfile,
  StructuredChapterSummary,
  StructuredHookEntry,
} from "../types.js";

const DEFAULT_ARC_THRESHOLDS: ArcThresholds = {
  windowChapters: 6,
  motifChapterHitThreshold: 4,
  roleStarvationChapters: 5,
  hookStallChapters: 5,
  minFreshnessForPass: 5.5,
};

const EDGE_FUNCTION_CHARS = new Set(
  "的了着在是和与被把给对向从到让用拿没不都就也还又再很最更才刚正只将会能想说道问看听走来去上下里外中后前这那他她它我你谁哪儿们个些种件条张把句块份只次轮场回家名位批座台套组封页行秒分时天周月年元度岁一二三四五六七八九十百千万亿两半每各所有半点".split(
    "",
  ),
);

const TITLE_SUFFIXES = [
  "副总",
  "老总",
  "总工",
  "总监",
  "顾问",
  "先生",
  "博士",
  "主任",
  "院长",
  "教授",
  "厂长",
  "工",
  "大人",
  "老爷",
  "少爷",
  "姑娘",
  "小姐",
  "哥",
  "姐",
];

export function resolveArcThresholds(profile: RubricProfile): ArcThresholds {
  return profile.arcThresholds ?? DEFAULT_ARC_THRESHOLDS;
}

function countOccurrences(text: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let idx = text.indexOf(needle);
  while (idx >= 0) {
    count += 1;
    idx = text.indexOf(needle, idx + needle.length);
  }
  return count;
}

function extractBracketedProperNouns(sources: readonly (string | undefined)[]): Set<string> {
  const nouns = new Set<string>();
  const re = /[「《【“"]([^」》】”"\s]{2,14})[」》】”"]/g;
  for (const src of sources) {
    if (!src) continue;
    for (const m of src.matchAll(re)) {
      const term = m[1]?.trim();
      if (!term) continue;
      nouns.add(term);
      // Add pure Chinese parts inside hyphenated terms like "星火-M5" -> "星火"
      for (const part of term.split(/[^\u4e00-\u9fff]+/)) {
        if (part.length >= 2) nouns.add(part);
      }
    }
  }
  return nouns;
}

function extractSummaryCharacterTokens(allSummaries: readonly StructuredChapterSummary[]): Set<string> {
  const names = new Set<string>();
  for (const s of allSummaries) {
    if (!s.characters) continue;
    // Split on punctuation, parens, and labels like "出场："/"提及："
    const cleaned = s.characters
      .replace(/（[^）]*）/g, "、")
      .replace(/\([^)]*\)/g, "、")
      .replace(/(?:主要|次要|出场|登场|明确提及|提及|核心|配角)[:：]/g, "、");
    for (const rawPart of cleaned.split(/[、，,;；/\s]+/)) {
      const token = rawPart.trim();
      if (!token) continue;
      // Extract 2-4 char Chinese person names or transliterated names with middle dot
      if (/^[\u4e00-\u9fff·•]{2,10}$/.test(token)) {
        names.add(token);
        if (/[·•]/.test(token)) {
          for (const sub of token.split(/[·•]+/)) {
            if (sub.length >= 2) names.add(sub);
          }
        }
      }
    }
  }
  return names;
}

function extractDynamicConcreteMotifs(options: {
  readonly windowChapters: readonly PreviousChapterSnippet[];
  readonly currentChapterText?: string;
  readonly fatigueLexicon: FatigueLexicon;
  readonly roleRoster?: RoleRoster;
  readonly allSummaries?: readonly StructuredChapterSummary[];
  readonly properNounSources: readonly (string | undefined)[];
  readonly coveredClusterPatterns: readonly string[];
}): MotifFatigueEntry[] {
  const {
    windowChapters,
    currentChapterText,
    fatigueLexicon,
    roleRoster,
    allSummaries,
    properNounSources,
    coveredClusterPatterns,
  } = options;
  const totalChapters = windowChapters.length;
  if (totalChapters < 4) return [];

  const stopwords = new Set<string>([
    ...fatigueLexicon.dynamicStopwords,
    ...(fatigueLexicon.domainKeepWords ?? []),
  ]);

  const roleTokens = new Set<string>();
  if (roleRoster) {
    for (const r of [...roleRoster.primary, ...roleRoster.secondary]) {
      roleTokens.add(r.name);
      for (const a of r.aliases) roleTokens.add(a);
    }
  }
  if (allSummaries && allSummaries.length > 0) {
    for (const name of extractSummaryCharacterTokens(allSummaries)) {
      roleTokens.add(name);
    }
  }

  const properNouns = extractBracketedProperNouns(properNounSources);

  // Per-chapter candidate counts (2..5 char concrete Chinese phrases)
  const docFreq = new Map<string, number>();
  const totalFreq = new Map<string, number>();
  const currentFreq = new Map<string, number>();
  const digitPrefixFreq = new Map<string, number>();

  for (let chIdx = 0; chIdx < windowChapters.length; chIdx += 1) {
    const text = windowChapters[chIdx]!.content;
    const isCurrent = currentChapterText !== undefined && chIdx === windowChapters.length - 1;
    const seenInDoc = new Set<string>();
    const runRe = /[\u4e00-\u9fff]{2,}/g;
    let runMatch: RegExpExecArray | null;
    while ((runMatch = runRe.exec(text)) !== null) {
      const run = runMatch[0]!;
      const runStart = runMatch.index;
      const precededByDigit = runStart > 0 && /[0-9０-９]/.test(text[runStart - 1]!);
      const maxLen = Math.min(5, run.length);
      for (let len = 2; len <= maxLen; len += 1) {
        for (let i = 0; i <= run.length - len; i += 1) {
          const gram = run.slice(i, i + len);
          if (EDGE_FUNCTION_CHARS.has(gram[0]!) || EDGE_FUNCTION_CHARS.has(gram[gram.length - 1]!)) continue;
          if (stopwords.has(gram)) continue;
          if (TITLE_SUFFIXES.some((suf) => gram.endsWith(suf) && gram.length <= suf.length + 2)) continue;

          // Exclude role names and proper nouns
          let skip = false;
          for (const rt of roleTokens) {
            if (rt.length >= 2 && (gram.includes(rt) || rt.includes(gram))) {
              skip = true;
              break;
            }
          }
          if (skip) continue;
          for (const pn of properNouns) {
            if (pn.length >= 2 && (gram === pn || pn.includes(gram) || gram.includes(pn))) {
              skip = true;
              break;
            }
          }
          if (skip) continue;
          // Exclude compound phrases composed around domain keep words or geographic stopwords
          for (const dw of fatigueLexicon.domainKeepWords ?? []) {
            if (dw.length >= 2 && gram.includes(dw)) {
              skip = true;
              break;
            }
          }
          if (skip) continue;
          // Exclude terms already tracked by fixed motif clusters
          if (coveredClusterPatterns.some((pat) => pat.includes(gram) || gram.includes(pat))) continue;

          totalFreq.set(gram, (totalFreq.get(gram) ?? 0) + 1);
          if (i === 0 && precededByDigit) {
            digitPrefixFreq.set(gram, (digitPrefixFreq.get(gram) ?? 0) + 1);
          }
          if (isCurrent) {
            currentFreq.set(gram, (currentFreq.get(gram) ?? 0) + 1);
          }
          if (!seenInDoc.has(gram)) {
            seenInDoc.add(gram);
            docFreq.set(gram, (docFreq.get(gram) ?? 0) + 1);
          }
        }
      }
    }
  }

  const minDocFreq = Math.max(3, Math.ceil(totalChapters * 0.6));
  const rawCandidates: Array<{ term: string; df: number; tf: number; cur: number }> = [];
  for (const [term, df] of docFreq.entries()) {
    const tf = totalFreq.get(term) ?? 0;
    if (df < minDocFreq || tf < 6) continue;
    // Reject broken classifier/unit fragments glued right after digits (e.g. "27家欧美" -> "家欧美")
    const digitHits = digitPrefixFreq.get(term) ?? 0;
    if (digitHits > 0 && digitHits >= tf * 0.45) continue;
    // Require concrete density (either 3-5 chars repeating across >=60% chapters, or 2 chars with high count)
    if (term.length === 2 && tf < Math.max(8, totalChapters * 1.5)) continue;
    rawCandidates.push({
      term,
      df,
      tf,
      cur: currentFreq.get(term) ?? 0,
    });
  }

  // Prefer longer, higher-frequency concrete phrases; subsume overlapping substrings
  rawCandidates.sort((a, b) => {
    if (b.term.length !== a.term.length) return b.term.length - a.term.length;
    if (b.df !== a.df) return b.df - a.df;
    return b.tf - a.tf;
  });

  const kept: typeof rawCandidates = [];
  const hasBoundaryOverlap = (a: string, b: string): boolean => {
    const maxOverlap = Math.min(a.length, b.length) - 1;
    for (let k = maxOverlap; k >= 2; k -= 1) {
      if (a.endsWith(b.slice(0, k)) || b.endsWith(a.slice(0, k))) return true;
    }
    return false;
  };
  for (const cand of rawCandidates) {
    const coveredByLonger = kept.some(
      (existing) =>
        (existing.term.includes(cand.term) && existing.tf >= cand.tf * 0.55) ||
        (cand.term.includes(existing.term) && existing.tf >= cand.tf * 0.7),
    );
    if (coveredByLonger) continue;
    if (kept.some((existing) => hasBoundaryOverlap(existing.term, cand.term))) continue;
    kept.push(cand);
    if (kept.length >= 5) break;
  }

  // Re-sort by df desc, tf desc
  kept.sort((a, b) => (b.df !== a.df ? b.df - a.df : b.tf - a.tf));

  return kept.map((item) => ({
    id: `dynamic_${item.term}`,
    label: `高频具象词「${item.term}」`,
    source: "dynamic",
    chaptersHitInWindow: item.df,
    windowSize: totalChapters,
    currentChapterHits: item.cur,
    totalHitsInWindow: item.tf,
    matchedSamples: [item.term],
    cooldownAdvice: `「${item.term}」在近 ${totalChapters} 章中已有 ${item.df} 章反复出现（共 ${item.tf} 次），建议接下来 3 章换新场景/新道具呈现。`,
  }));
}

function computeRoleStarvation(options: {
  readonly currentChapter: number;
  readonly roleRoster?: RoleRoster;
  readonly allSummaries: readonly StructuredChapterSummary[];
  readonly windowChapters: readonly PreviousChapterSnippet[];
  readonly threshold: number;
}): RoleStarvationItem[] {
  const { currentChapter, roleRoster, allSummaries, windowChapters, threshold } = options;
  if (!roleRoster || roleRoster.primary.length === 0 || currentChapter < threshold) return [];

  const starved: RoleStarvationItem[] = [];
  for (const role of roleRoster.primary) {
    if (role.retired) continue;
    let lastSeen: number | null = null;

    // Check summaries across full written history first
    for (const s of allSummaries) {
      if (s.chapter > currentChapter) continue;
      // Only treat as real appearance if in `characters` field (excluding purely "提及" if separable) or fallback events
      const charText = s.characters ?? "";
      const activePart = charText.split(/明确提及|提及[:：]/)[0] ?? charText;
      const haystack = activePart.trim() ? activePart : (s.events ?? "");
      if (role.aliases.some((alias) => haystack.includes(alias))) {
        if (lastSeen === null || s.chapter > lastSeen) lastSeen = s.chapter;
      }
    }

    // Also scan full text of recent window chapters (more accurate for the latest chapter before summary settles)
    for (const ch of windowChapters) {
      if (ch.chapterNumber > currentChapter) continue;
      const hits = role.aliases.reduce((acc, alias) => acc + countOccurrences(ch.content, alias), 0);
      // Require >=2 mentions in body text to count as on-screen presence rather than passing name-drop
      if (hits >= 2) {
        if (lastSeen === null || ch.chapterNumber > lastSeen) lastSeen = ch.chapterNumber;
      }
    }

    const since = lastSeen === null ? currentChapter : currentChapter - lastSeen;
    if (since >= threshold) {
      starved.push({
        name: role.name,
        tier: role.tier,
        lastSeenChapter: lastSeen,
        chaptersSinceLastSeen: since,
      });
    }
  }

  return starved.sort((a, b) => b.chaptersSinceLastSeen - a.chaptersSinceLastSeen);
}

function computeStalledHooks(options: {
  readonly currentChapter: number;
  readonly structuredHooks?: readonly StructuredHookEntry[];
  readonly threshold: number;
}): HookStallItem[] {
  const { currentChapter, structuredHooks, threshold } = options;
  if (!structuredHooks || structuredHooks.length === 0 || currentChapter < threshold) return [];

  const stalled: HookStallItem[] = [];
  for (const hook of structuredHooks) {
    const status = hook.status.toLowerCase();
    if (status !== "open" && status !== "progressing") continue;
    // Skip newly opened hooks or hooks whose lastAdvancedChapter isn't tracked yet
    const anchor = hook.lastAdvancedChapter > 0 ? hook.lastAdvancedChapter : hook.startChapter;
    if (anchor <= 0 || anchor > currentChapter) continue;
    const chaptersStalled = currentChapter - anchor;
    if (chaptersStalled >= threshold) {
      stalled.push({
        hookId: hook.hookId,
        type: hook.type,
        status: hook.status,
        lastAdvancedChapter: anchor,
        chaptersStalled,
        expectedPayoff: hook.expectedPayoff?.slice(0, 140),
      });
    }
  }

  return stalled.sort((a, b) => b.chaptersStalled - a.chaptersStalled);
}

function computeConsecutiveHighTension(options: {
  readonly windowChapters: readonly PreviousChapterSnippet[];
  readonly allSummaries: readonly StructuredChapterSummary[];
  readonly fatigueLexicon: FatigueLexicon;
}): number {
  const { windowChapters, allSummaries, fatigueLexicon } = options;
  if (windowChapters.length === 0) return 0;

  const summaryMap = new Map<number, StructuredChapterSummary>();
  for (const s of allSummaries) summaryMap.set(s.chapter, s);

  let streak = 0;
  for (let i = windowChapters.length - 1; i >= 0; i -= 1) {
    const ch = windowChapters[i]!;
    const tensionHits = fatigueLexicon.highTensionSignals.reduce(
      (acc, sig) => acc + countOccurrences(ch.content, sig),
      0,
    );
    const breathingHits = fatigueLexicon.breathingSignals.reduce(
      (acc, sig) => acc + countOccurrences(ch.content, sig),
      0,
    );
    const mood = summaryMap.get(ch.chapterNumber)?.mood ?? "";
    const moodTense = /紧绷|压迫|高压|紧迫|冷峻|肃杀|危机/.test(mood);
    const moodRelax = /轻松|舒缓|温情|日常|松弛/.test(mood);

    const isHighTension = (tensionHits >= 3 && breathingHits <= 1) || (moodTense && !moodRelax && breathingHits === 0);
    if (isHighTension) {
      streak += 1;
    } else {
      break;
    }
  }

  return streak;
}

export function analyzeArcFatigueForWindow(options: {
  readonly windowChapters: readonly PreviousChapterSnippet[];
  readonly currentChapterNumber: number;
  readonly allSummaries: readonly StructuredChapterSummary[];
  readonly structuredHooks?: readonly StructuredHookEntry[];
  readonly roleRoster?: RoleRoster;
  readonly properNounSources: readonly (string | undefined)[];
  readonly profile: RubricProfile;
  readonly fatigueLexicon: FatigueLexicon;
  readonly includeCurrentInIssues?: boolean;
  readonly respectFullWindow?: boolean;
}): { metrics: ArcFatigueMetrics; issues: L1Issue[] } {
  const {
    windowChapters,
    currentChapterNumber,
    allSummaries,
    structuredHooks,
    roleRoster,
    properNounSources,
    profile,
    fatigueLexicon: baseFatigueLexicon,
    includeCurrentInIssues,
    respectFullWindow,
  } = options;

  const fatigueLexicon = resolveEffectiveFatigueLexicon(baseFatigueLexicon, profile);
  const thresholds = resolveArcThresholds(profile);
  const effectiveWindow = respectFullWindow
    ? [...windowChapters]
    : windowChapters.slice(-thresholds.windowChapters);
  const windowSize = effectiveWindow.length;
  const issues: L1Issue[] = [];
  const overusedMotifs: MotifFatigueEntry[] = [];

  if (windowSize >= 3) {
    const scaledHitThreshold = respectFullWindow
      ? Math.max(thresholds.motifChapterHitThreshold, Math.ceil(windowSize * 0.55))
      : thresholds.motifChapterHitThreshold;

    for (const cluster of fatigueLexicon.motifClusters) {
      let chaptersHit = 0;
      let priorChaptersHit = 0;
      let totalHits = 0;
      let currentHits = 0;
      const sampleSet = new Set<string>();

      for (let i = 0; i < effectiveWindow.length; i += 1) {
        const ch = effectiveWindow[i]!;
        let chHits = 0;
        for (const pat of cluster.patterns) {
          const c = countOccurrences(ch.content, pat);
          if (c > 0) {
            chHits += c;
            if (sampleSet.size < 4) sampleSet.add(pat);
          }
        }
        if (chHits > 0) {
          chaptersHit += 1;
          totalHits += chHits;
          if (i === effectiveWindow.length - 1) {
            currentHits = chHits;
          } else {
            priorChaptersHit += 1;
          }
        }
      }

      const scaledClusterCap = respectFullWindow
        ? Math.max(cluster.maxChaptersInWindow, Math.ceil((cluster.maxChaptersInWindow / thresholds.windowChapters) * windowSize))
        : cluster.maxChaptersInWindow;
      const chapterLimit = Math.min(scaledClusterCap, scaledHitThreshold);
      const isOverused =
        chaptersHit >= Math.max(3, chapterLimit + 1) ||
        (chaptersHit >= scaledHitThreshold && totalHits >= chaptersHit + 2);

      if (isOverused) {
        overusedMotifs.push({
          id: cluster.id,
          label: cluster.label,
          source: "cluster",
          chaptersHitInWindow: chaptersHit,
          windowSize,
          currentChapterHits: currentHits,
          totalHitsInWindow: totalHits,
          matchedSamples: Array.from(sampleSet),
          cooldownAdvice: cluster.cooldownAdvice,
        });

        // Only emit a single-chapter L1 issue when prior chapters ALREADY saturated the motif AND current chapter repeats it again
        if (includeCurrentInIssues && priorChaptersHit >= chapterLimit && currentHits > 0) {
          const isMedium = currentHits >= 3 || (priorChaptersHit >= chapterLimit + 1 && currentHits >= 2);
          issues.push({
            code: `motif_fatigue_${cluster.id}`,
            category: "fatigue",
            severity: isMedium ? "medium" : "mild",
            message: `跨章意象透支：「${cluster.label}」在近 ${windowSize} 章已命中 ${chaptersHit} 章（本章再出现 ${currentHits} 次）`,
            quote: Array.from(sampleSet).join(" / "),
            suggestion: cluster.cooldownAdvice,
          });
        }
      }
    }

    // Track B: book-adaptive dynamic concrete motif extraction (advisory for L2 / filtered against characters & places)
    const coveredPatterns = fatigueLexicon.motifClusters.flatMap((c) => c.patterns);
    const dynamicMotifs = extractDynamicConcreteMotifs({
      windowChapters: effectiveWindow,
      currentChapterText: includeCurrentInIssues ? effectiveWindow[effectiveWindow.length - 1]?.content : undefined,
      fatigueLexicon,
      roleRoster,
      allSummaries,
      properNounSources,
      coveredClusterPatterns: coveredPatterns,
    });
    overusedMotifs.push(...dynamicMotifs);
  }

  const starvedPrimaryRoles = computeRoleStarvation({
    currentChapter: currentChapterNumber,
    roleRoster,
    allSummaries,
    windowChapters: effectiveWindow,
    threshold: thresholds.roleStarvationChapters,
  });

  const stalledHooks = computeStalledHooks({
    currentChapter: currentChapterNumber,
    structuredHooks,
    threshold: thresholds.hookStallChapters,
  });

  const consecutiveHighTensionChapters = computeConsecutiveHighTension({
    windowChapters: effectiveWindow,
    allSummaries,
    fatigueLexicon,
  });

  const cooldownMotifs = overusedMotifs.map((m) =>
    m.source === "cluster"
      ? `${m.label}（${m.matchedSamples.slice(0, 3).join("/")}）`
      : m.matchedSamples[0] ?? m.label,
  );

  return {
    metrics: {
      windowSize,
      overusedMotifs,
      cooldownMotifs,
      starvedPrimaryRoles,
      stalledHooks,
      consecutiveHighTensionChapters,
    },
    issues,
  };
}

export function analyzeArcFatigueForChapter(options: {
  readonly chapter: LoadedChapter;
  readonly profile: RubricProfile;
  readonly fatigueLexicon: FatigueLexicon;
}): { metrics: ArcFatigueMetrics; issues: L1Issue[] } {
  const { chapter, profile, fatigueLexicon } = options;
  const prevChapters = chapter.storyContext?.previousChapters ?? [];
  const currentNum = chapter.meta.chapterNumber ?? prevChapters.length + 1;

  const combinedWindow: PreviousChapterSnippet[] = [
    ...prevChapters,
    {
      chapterNumber: currentNum,
      title: chapter.meta.chapterTitle,
      content: chapter.content,
    },
  ];

  return analyzeArcFatigueForWindow({
    windowChapters: combinedWindow,
    currentChapterNumber: currentNum,
    allSummaries: chapter.storyContext?.allChapterSummaries ?? chapter.storyContext?.structuredSummaries ?? [],
    structuredHooks: chapter.storyContext?.structuredHooks,
    roleRoster: chapter.storyContext?.roleRoster,
    properNounSources: [
      chapter.meta.bookTitle,
      chapter.meta.bookId,
      chapter.storyContext?.bookRules,
      chapter.storyContext?.styleGuide,
    ],
    profile,
    fatigueLexicon,
    includeCurrentInIssues: true,
  });
}
