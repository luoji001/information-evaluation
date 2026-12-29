import { z } from "zod";

export const VerdictStatusSchema = z.enum(["PASS", "REVISE", "REJECT"]);
export type VerdictStatus = z.infer<typeof VerdictStatusSchema>;

export const SeveritySchema = z.enum(["severe", "medium", "mild"]);
export type Severity = z.infer<typeof SeveritySchema>;

export const ProviderNameSchema = z.enum(["agy", "gemini"]);
export type ProviderName = z.infer<typeof ProviderNameSchema>;

export const NarrativeStyleSchema = z.enum(["commercial-serial", "realistic-drama", "literary"]);
export type NarrativeStyle = z.infer<typeof NarrativeStyleSchema>;

export const WritingModeSchema = z.enum(["outline", "discovery"]);
export type WritingMode = z.infer<typeof WritingModeSchema>;

export interface ArcThresholds {
  readonly windowChapters: number;
  readonly motifChapterHitThreshold: number;
  readonly roleStarvationChapters: number;
  readonly hookStallChapters: number;
  readonly minFreshnessForPass: number;
}

export interface RetentionCriteria {
  readonly readerPersona?: string;
  readonly payoffLabel?: string;
  readonly payoffAnchors?: string;
  readonly cliffhangerAnchors?: string;
  readonly freshnessExamples?: string;
  readonly antiPatternNote?: string;
}

export interface ArcAuditCriteria {
  readonly structureExamples?: string;
  readonly keepStrengthExamples?: string;
  readonly directiveExamples?: string;
  readonly fallbackDirectives?: readonly string[];
}

export interface RubricLexiconOverrides {
  readonly extraDomainKeepWords?: readonly string[];
  readonly extraForbiddenTerms?: readonly string[];
  readonly disableDefaultForbiddenTerms?: boolean;
  readonly extraMotifClusters?: readonly FatigueMotifCluster[];
  readonly disabledMotifClusterIds?: readonly string[];
  readonly extraHighTensionSignals?: readonly string[];
  readonly extraBreathingSignals?: readonly string[];
}

export interface RubricProfile {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly narrativeStyle?: NarrativeStyle;
  readonly genreHints: readonly string[];
  readonly weights: {
    readonly retention: number;
    readonly logic: number;
    readonly prose: number;
    readonly craftL1: number;
  };
  readonly thresholds: {
    readonly passOverall: number;
    readonly reviseOverall: number;
    readonly minDimensionForPass: number;
    readonly minDimensionForRevise: number;
    readonly maxSevereIssuesForPass: number;
    readonly maxMediumIssuesForPass?: number;
    readonly blockSevereWordOverrun?: boolean;
    readonly maxNoAiScoreForPass: number;
    readonly maxNoAiScoreForRevise: number;
    readonly maxCrossRepeatRatio: number;
  };
  readonly wordCount: {
    readonly min: number;
    readonly target: number;
    readonly max: number;
  };
  readonly readability: {
    readonly maxParagraphChars: number;
    readonly maxLongParagraphRatio: number;
    readonly minDialogueRatio: number;
    readonly maxDialogueRatio: number;
  };
  readonly arcThresholds?: ArcThresholds;
  readonly preserveStrengths?: readonly string[];
  readonly retentionCriteria?: RetentionCriteria;
  readonly arcAuditCriteria?: ArcAuditCriteria;
  readonly lexiconOverrides?: RubricLexiconOverrides;
  readonly genreGuidance: string;
}

export interface FatigueMotifCluster {
  readonly id: string;
  readonly label: string;
  readonly patterns: readonly string[];
  readonly maxChaptersInWindow: number;
  readonly cooldownAdvice: string;
}

export interface FatigueLexicon {
  readonly version: string;
  readonly motifClusters: readonly FatigueMotifCluster[];
  readonly highTensionSignals: readonly string[];
  readonly breathingSignals: readonly string[];
  readonly dynamicStopwords: readonly string[];
  readonly domainKeepWords?: readonly string[];
}

export interface NoAiLexicon {
  readonly version: string;
  readonly cliches: readonly string[];
  readonly stockWords: readonly string[];
  readonly emotionTelling: readonly string[];
  readonly defaultActionWords: readonly string[];
  readonly endingPreachPatterns: readonly string[];
  readonly templatePatterns: readonly string[];
  readonly dialogueModalParticles: readonly string[];
  readonly dialogueManualPatterns: readonly string[];
  readonly defaultForbiddenTerms: readonly string[];
}

export interface ChapterMeta {
  readonly bookId?: string;
  readonly bookTitle?: string;
  readonly genre?: string;
  readonly platform?: string;
  readonly evalProfile?: string;
  readonly writingMode?: WritingMode;
  readonly chapterNumber?: number;
  readonly chapterTitle: string;
  readonly sourcePath: string;
  readonly wordCountMin?: number;
  readonly wordCountTarget?: number;
  readonly wordCountMax?: number;
}

export interface PreviousChapterSnippet {
  readonly chapterNumber: number;
  readonly title: string;
  readonly content: string;
}

export interface StructuredChapterSummary {
  readonly chapter: number;
  readonly title: string;
  readonly characters?: string;
  readonly events?: string;
  readonly stateChanges?: string;
  readonly hookActivity?: string;
  readonly mood?: string;
  readonly chapterType?: string;
}

export interface StructuredHookEntry {
  readonly hookId: string;
  readonly startChapter: number;
  readonly type: string;
  readonly status: string;
  readonly lastAdvancedChapter: number;
  readonly expectedPayoff?: string;
  readonly notes?: string;
}

export interface RoleRosterEntry {
  readonly name: string;
  readonly tier: "primary" | "secondary";
  readonly aliases: readonly string[];
  readonly retired?: boolean;
}

export interface RoleRoster {
  readonly primary: readonly RoleRosterEntry[];
  readonly secondary: readonly RoleRosterEntry[];
}

export interface BookStoryContext {
  readonly previousSummaries: readonly string[];
  readonly structuredSummaries?: readonly StructuredChapterSummary[];
  readonly allChapterSummaries?: readonly StructuredChapterSummary[];
  readonly currentState?: string;
  readonly pendingHooks?: string;
  readonly structuredHooks?: readonly StructuredHookEntry[];
  readonly bookRules?: string;
  readonly bookForbiddenTerms?: readonly string[];
  readonly styleGuide?: string;
  readonly roleCards?: string;
  readonly roleRoster?: RoleRoster;
  readonly outlineDigest?: string;
  readonly dailyIdeas?: string;
  readonly previousChapters: readonly PreviousChapterSnippet[];
}

export interface LoadedChapter {
  readonly meta: ChapterMeta;
  readonly content: string;
  readonly storyContext?: BookStoryContext;
  readonly adapter: "inkos" | "standalone";
}

export interface L1Issue {
  readonly code: string;
  readonly category: "readability" | "noai" | "repetition" | "rules" | "fatigue";
  readonly severity: Severity;
  readonly message: string;
  readonly quote?: string;
  readonly suggestion?: string;
}

export interface ReadabilityMetrics {
  readonly zhCharCount: number;
  readonly nonWhitespaceChars: number;
  readonly paragraphCount: number;
  readonly sentenceCount: number;
  readonly avgParagraphChars: number;
  readonly maxParagraphChars: number;
  readonly longParagraphCount: number;
  readonly longParagraphRatio: number;
  readonly paragraphLengthStdDev: number;
  readonly avgSentenceChars: number;
  readonly sentenceLengthStdDev: number;
  readonly dialogueCharCount: number;
  readonly dialogueRatio: number;
  readonly openingHasSignal: boolean;
  readonly endingLooksClosed: boolean;
}

export interface NoAiDimensionScore {
  readonly score: number;
  readonly hits: readonly string[];
  readonly detail: string;
}

export interface NoAiMetrics {
  readonly totalScore: number; // 0-100, higher means more AI-flavored
  readonly level: "清爽" | "轻微" | "明显" | "严重";
  readonly dimensions: {
    readonly cliche: NoAiDimensionScore;
    readonly stock: NoAiDimensionScore;
    readonly emotion: NoAiDimensionScore;
    readonly template: NoAiDimensionScore;
    readonly structure: NoAiDimensionScore;
    readonly dilution: NoAiDimensionScore;
    readonly formula: NoAiDimensionScore;
    readonly defaultword: NoAiDimensionScore;
    readonly dialogueMechanical: NoAiDimensionScore;
    readonly modernBroadcast?: NoAiDimensionScore;
  };
}

export interface RepetitionMetrics {
  readonly intraRepeatRatio: number;
  readonly crossRepeatRatio: number;
  readonly repeatedSamples: readonly string[];
  readonly maxParagraphBigramJaccard: number;
}

export interface RulesMetrics {
  readonly forbiddenHits: readonly string[];
  readonly placeholderHits: readonly string[];
  readonly truncatedEnding: boolean;
  readonly externalLinkHits?: readonly string[];
  readonly platformSafetyHits?: readonly string[];
  readonly unsegmentedContent?: boolean;
}

export interface MotifFatigueEntry {
  readonly id: string;
  readonly label: string;
  readonly source: "cluster" | "dynamic";
  readonly chaptersHitInWindow: number;
  readonly windowSize: number;
  readonly currentChapterHits: number;
  readonly totalHitsInWindow: number;
  readonly matchedSamples: readonly string[];
  readonly cooldownAdvice: string;
}

export interface RoleStarvationItem {
  readonly name: string;
  readonly tier: "primary" | "secondary";
  readonly lastSeenChapter: number | null;
  readonly chaptersSinceLastSeen: number;
}

export interface HookStallItem {
  readonly hookId: string;
  readonly type: string;
  readonly status: string;
  readonly lastAdvancedChapter: number;
  readonly chaptersStalled: number;
  readonly expectedPayoff?: string;
}

export interface ArcFatigueMetrics {
  readonly windowSize: number;
  readonly overusedMotifs: readonly MotifFatigueEntry[];
  readonly cooldownMotifs: readonly string[];
  readonly starvedPrimaryRoles: readonly RoleStarvationItem[];
  readonly stalledHooks: readonly HookStallItem[];
  readonly consecutiveHighTensionChapters: number;
}

export interface L1Report {
  readonly score: number; // 0-10 normalized craft score
  readonly readability: ReadabilityMetrics;
  readonly noai: NoAiMetrics;
  readonly repetition: RepetitionMetrics;
  readonly rules: RulesMetrics;
  readonly arcFatigue?: ArcFatigueMetrics;
  readonly issues: readonly L1Issue[];
}

export interface EvidenceIssue {
  readonly severity: Severity;
  readonly title: string;
  readonly quote: string;
  readonly quoteVerified?: boolean;
  readonly contextQuote?: string;
  readonly contextQuoteVerified?: boolean;
  readonly explanation: string;
  readonly fixSuggestion: string;
}

export interface RetentionPassResult {
  readonly scores: {
    readonly openingHook: number;
    readonly midProgression: number;
    readonly climaxAndPayoff: number;
    readonly cliffhanger: number;
    readonly freshnessAndVariation?: number;
    readonly overall: number;
  };
  readonly summary: string;
  readonly strengths: readonly string[];
  readonly dropOffRisks: readonly EvidenceIssue[];
}

export interface LogicPassResult {
  readonly scores: {
    readonly causality: number;
    readonly characterMotivation: number;
    readonly worldAndContinuity: number;
    readonly intelligenceConsistency: number;
    readonly overall: number;
  };
  readonly summary: string;
  readonly verifiedFactsChecked: readonly string[];
  readonly issues: readonly EvidenceIssue[];
}

export interface ProsePassResult {
  readonly scores: {
    readonly visualShowing: number;
    readonly dialogueVividness: number;
    readonly rhythmAndFlow: number;
    readonly antiSlopAuthenticity: number;
    readonly overall: number;
  };
  readonly styleTags: readonly string[];
  readonly summary: string;
  readonly standoutLines: readonly string[];
  readonly issues: readonly EvidenceIssue[];
}

export interface EditorialVerdictPassResult {
  readonly summary: string;
  readonly readerExpectationNextChapter: string;
  readonly topFixes: readonly {
    readonly priority: number;
    readonly dimension: "retention" | "logic" | "prose" | "l1";
    readonly severity: Severity;
    readonly title: string;
    readonly quote: string;
    readonly quoteVerified?: boolean;
    readonly action: string;
  }[];
  readonly preserveHighlights: readonly {
    readonly quote: string;
    readonly quoteVerified?: boolean;
    readonly reason: string;
  }[];
}

export interface LlmUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly cacheReadTokens: number;
  readonly durationMs: number;
  readonly model: string;
  readonly provider: ProviderName;
}

export interface L2Report {
  readonly retention: RetentionPassResult;
  readonly logic: LogicPassResult;
  readonly prose: ProsePassResult;
  readonly editorial: EditorialVerdictPassResult;
  readonly evidenceStats: {
    readonly totalCitations: number;
    readonly verifiedCitations: number;
    readonly verificationRate: number;
  };
  readonly usageByPass: Readonly<Record<string, LlmUsage>>;
  readonly totalUsage: {
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly totalTokens: number;
    readonly durationMs: number;
  };
}

export interface FinalVerdict {
  readonly status: VerdictStatus;
  readonly exitCode: 0 | 2 | 3;
  readonly overallScore: number;
  readonly dimensions: {
    readonly retention?: number;
    readonly logic?: number;
    readonly prose?: number;
    readonly craftL1: number;
  };
  readonly severeIssueCount: number;
  readonly mediumIssueCount: number;
  readonly mildIssueCount: number;
  readonly reasons: readonly string[];
}

export interface ChapterEvaluationResult {
  readonly runId: string;
  readonly createdAt: string;
  readonly mode: "full" | "l1-only";
  readonly profileId: string;
  readonly profileName: string;
  readonly contentSha256?: string;
  readonly rubricFingerprint?: string;
  readonly fromCache?: boolean;
  readonly chapter: ChapterMeta;
  readonly l1: L1Report;
  readonly l2?: L2Report;
  readonly verdict: FinalVerdict;
}

export interface BlindRoundResult {
  readonly order: "V1_FIRST" | "V2_FIRST";
  readonly winnerSlot: "A" | "B" | "TIE";
  readonly winnerVersion: "V1" | "V2" | "TIE";
  readonly retentionWinner: "V1" | "V2" | "TIE";
  readonly logicWinner: "V1" | "V2" | "TIE";
  readonly proseWinner: "V1" | "V2" | "TIE";
  readonly reasoning: string;
  readonly v1Strengths: readonly string[];
  readonly v2Strengths: readonly string[];
  readonly usage: LlmUsage;
}

export interface BlindCompareResult {
  readonly runId: string;
  readonly createdAt: string;
  readonly profileId: string;
  readonly v1Label: string;
  readonly v2Label: string;
  readonly v1L1: L1Report;
  readonly v2L1: L1Report;
  readonly rounds: readonly [BlindRoundResult, BlindRoundResult];
  readonly finalWinner: "V1" | "V2" | "TIE" | "INCONSISTENT";
  readonly consistentAcrossOrders: boolean;
  readonly summary: string;
  readonly totalUsage: {
    readonly promptTokens: number;
    readonly completionTokens: number;
    readonly totalTokens: number;
    readonly durationMs: number;
  };
}

export interface ArcMacroIssue {
  readonly severity: Severity;
  readonly category:
    | "structure_repetition"
    | "cast_imbalance"
    | "hook_stall"
    | "stakes_and_cost"
    | "pacing_fatigue"
    | "foreshadowing_gap"
    | "motif_overuse";
  readonly title: string;
  readonly detail: string;
  readonly affectedChapters: readonly number[];
  readonly steeringAction: string;
}

export interface ArcAuditPassResult {
  readonly scores: {
    readonly structureVariety: number;
    readonly castAndThreadBalance: number;
    readonly stakesAndCost: number;
    readonly pacingBreathing: number;
    readonly foreshadowingReadiness: number;
    readonly overall: number;
  };
  readonly summary: string;
  readonly mustKeepStrengths: readonly string[];
  readonly macroIssues: readonly ArcMacroIssue[];
  readonly nextChapterDirectives: readonly string[];
  readonly cooldownMotifs: readonly string[];
}

export interface ArcEvaluationResult {
  readonly runId: string;
  readonly createdAt: string;
  readonly mode: "full" | "l1-only";
  readonly profileId: string;
  readonly bookId: string;
  readonly bookTitle: string;
  readonly fromChapter: number;
  readonly toChapter: number;
  readonly windowSize: number;
  readonly fatigue: ArcFatigueMetrics;
  readonly audit?: ArcAuditPassResult;
  readonly usage?: LlmUsage;
  readonly steeringBrief: string;
}

export interface BookEvaluationResult {
  readonly runId: string;
  readonly createdAt: string;
  readonly mode: "full" | "l1-only";
  readonly profileId: string;
  readonly bookId: string;
  readonly bookTitle: string;
  readonly chapterCount: number;
  readonly passCount: number;
  readonly reviseCount: number;
  readonly rejectCount: number;
  readonly averages: {
    readonly overall: number;
    readonly craftL1: number;
    readonly retention?: number;
    readonly logic?: number;
    readonly prose?: number;
    readonly noaiScore: number;
    readonly zhCharCount: number;
  };
  readonly chapters: readonly ChapterEvaluationResult[];
  readonly topRecurringIssues: readonly {
    readonly label: string;
    readonly count: number;
    readonly chapters: readonly number[];
  }[];
  readonly arcAudit?: ArcEvaluationResult;
}
