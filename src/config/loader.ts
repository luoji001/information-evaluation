import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { FatigueLexicon, NoAiLexicon, ProviderName, RubricProfile } from "../types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(__dirname, "../..");

let envLoaded = false;
export function loadDotEnvIfExists(): void {
  if (envLoaded) return;
  envLoaded = true;
  const envPath = join(REPO_ROOT, ".env");
  if (!existsSync(envPath)) return;
  try {
    process.loadEnvFile(envPath);
  } catch {
    // Ignore malformed .env or unsupported runtime
  }
}

const RubricProfileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  genreHints: z.array(z.string()),
  weights: z.object({
    retention: z.number().min(0).max(1),
    logic: z.number().min(0).max(1),
    prose: z.number().min(0).max(1),
    craftL1: z.number().min(0).max(1),
  }),
  thresholds: z.object({
    passOverall: z.number().min(0).max(10),
    reviseOverall: z.number().min(0).max(10),
    minDimensionForPass: z.number().min(0).max(10),
    minDimensionForRevise: z.number().min(0).max(10),
    maxSevereIssuesForPass: z.number().int().min(0),
    maxMediumIssuesForPass: z.number().int().min(1).optional(),
    blockSevereWordOverrun: z.boolean().optional(),
    maxNoAiScoreForPass: z.number().min(0).max(100),
    maxNoAiScoreForRevise: z.number().min(0).max(100),
    maxCrossRepeatRatio: z.number().min(0).max(1),
  }),
  wordCount: z.object({
    min: z.number().int().min(100),
    target: z.number().int().min(100),
    max: z.number().int().min(100),
  }),
  readability: z.object({
    maxParagraphChars: z.number().int().min(40),
    maxLongParagraphRatio: z.number().min(0).max(1),
    minDialogueRatio: z.number().min(0).max(1),
    maxDialogueRatio: z.number().min(0).max(1),
  }),
  arcThresholds: z
    .object({
      windowChapters: z.number().int().min(2).max(20),
      motifChapterHitThreshold: z.number().int().min(2).max(20),
      roleStarvationChapters: z.number().int().min(2).max(30),
      hookStallChapters: z.number().int().min(2).max(30),
      minFreshnessForPass: z.number().min(0).max(10),
    })
    .optional(),
  preserveStrengths: z.array(z.string()).optional(),
  genreGuidance: z.string(),
});

const FatigueLexiconSchema = z.object({
  version: z.string(),
  motifClusters: z.array(
    z.object({
      id: z.string().min(1),
      label: z.string().min(1),
      patterns: z.array(z.string().min(1)),
      maxChaptersInWindow: z.number().int().min(1),
      cooldownAdvice: z.string().min(1),
    }),
  ),
  highTensionSignals: z.array(z.string()),
  breathingSignals: z.array(z.string()),
  dynamicStopwords: z.array(z.string()),
  domainKeepWords: z.array(z.string()).optional(),
});

const NoAiLexiconSchema = z.object({
  version: z.string(),
  cliches: z.array(z.string()),
  stockWords: z.array(z.string()),
  emotionTelling: z.array(z.string()),
  defaultActionWords: z.array(z.string()),
  endingPreachPatterns: z.array(z.string()),
  templatePatterns: z.array(z.string()),
  dialogueModalParticles: z.array(z.string()),
  dialogueManualPatterns: z.array(z.string()),
  defaultForbiddenTerms: z.array(z.string()),
});

export function listRubricProfiles(): RubricProfile[] {
  const dir = join(REPO_ROOT, "config/rubrics");
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  return files.map((file) => {
    const raw = JSON.parse(readFileSync(join(dir, file), "utf-8")) as unknown;
    return RubricProfileSchema.parse(raw);
  });
}

export function loadRubricProfile(profileId?: string, genreHint?: string): RubricProfile {
  const profiles = listRubricProfiles();
  if (profiles.length === 0) {
    throw new Error("No rubric profiles found under config/rubrics/");
  }

  if (profileId && profileId !== "auto") {
    const exact = profiles.find((p) => p.id === profileId);
    if (!exact) {
      throw new Error(`Unknown rubric profile "${profileId}". Available: ${profiles.map((p) => p.id).join(", ")}`);
    }
    return exact;
  }

  if (genreHint) {
    const normalized = genreHint.toLowerCase();
    for (const profile of profiles) {
      if (profile.id === "default") continue;
      if (profile.genreHints.some((hint) => normalized.includes(hint.toLowerCase()))) {
        return profile;
      }
    }
  }

  return profiles.find((p) => p.id === "default") ?? profiles[0]!;
}

export function loadNoAiLexicon(customPath?: string): NoAiLexicon {
  const lexiconPath = customPath ? resolve(customPath) : join(REPO_ROOT, "config/lexicons/zh-noai.json");
  const raw = JSON.parse(readFileSync(lexiconPath, "utf-8")) as unknown;
  return NoAiLexiconSchema.parse(raw);
}

export function loadFatigueLexicon(customPath?: string): FatigueLexicon {
  const lexiconPath = customPath ? resolve(customPath) : join(REPO_ROOT, "config/lexicons/zh-fatigue.json");
  const raw = JSON.parse(readFileSync(lexiconPath, "utf-8")) as unknown;
  return FatigueLexiconSchema.parse(raw);
}

export type JudgePreset = "default" | "cross-family";

export interface RuntimeLlmConfig {
  readonly provider: ProviderName;
  readonly preset: JudgePreset;
  readonly model: string;
  readonly passModels: {
    readonly retention: string;
    readonly logic: string;
    readonly prose: string;
    readonly verdict: string;
    readonly compare: string;
    readonly arc: string;
  };
  readonly agy: {
    readonly command: string;
    readonly timeoutMs: number;
    readonly maxRetries: number;
  };
  readonly gemini: {
    readonly apiKey: string;
    readonly baseUrl: string;
    readonly timeoutMs: number;
    readonly maxRetries: number;
  };
}

export function resolveRuntimeLlmConfig(overrides?: {
  readonly provider?: ProviderName;
  readonly preset?: JudgePreset;
  readonly model?: string;
  readonly agyCommand?: string;
  readonly timeoutMs?: number;
}): RuntimeLlmConfig {
  loadDotEnvIfExists();
  const envProvider = process.env.EVAL_PROVIDER?.trim().toLowerCase();
  const provider: ProviderName =
    overrides?.provider ?? (envProvider === "gemini" ? "gemini" : "agy");

  const envPreset = process.env.EVAL_PRESET?.trim().toLowerCase();
  const preset: JudgePreset =
    overrides?.preset ?? (envPreset === "cross-family" ? "cross-family" : "default");

  const defaultModel =
    provider === "agy"
      ? (process.env.EVAL_AGY_MODEL?.trim() || "gemini-4-neon-high")
      : (process.env.GEMINI_MODEL?.trim() || "gemini-2.5-pro");

  const explicitModel = overrides?.model?.trim();
  const model = explicitModel || defaultModel;

  const parseIntOr = (val: string | undefined, fallback: number): number => {
    const n = Number.parseInt(val ?? "", 10);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };

  // Cross-family preset (agy only, unless user explicitly pins all passes with --model):
  // Pair Claude Sonnet 5.5 for retention/prose/compare with Gemini Neon High for long-context logic/arc.
  const useCrossFamily = provider === "agy" && preset === "cross-family" && !explicitModel;
  const crossRetentionProse = process.env.EVAL_CROSS_PROSE_MODEL?.trim() || "claude-sonnet-5-5-medium";
  const crossLogicArc = process.env.EVAL_CROSS_LOGIC_MODEL?.trim() || "gemini-4-neon-high";
  const crossVerdict = process.env.EVAL_CROSS_VERDICT_MODEL?.trim() || "gemini-4-neon-medium";

  return {
    provider,
    preset,
    model,
    passModels: {
      retention: explicitModel || process.env.EVAL_MODEL_RETENTION?.trim() || (useCrossFamily ? crossRetentionProse : model),
      logic: explicitModel || process.env.EVAL_MODEL_LOGIC?.trim() || (useCrossFamily ? crossLogicArc : model),
      prose: explicitModel || process.env.EVAL_MODEL_PROSE?.trim() || (useCrossFamily ? crossRetentionProse : model),
      verdict: explicitModel || process.env.EVAL_MODEL_VERDICT?.trim() || (useCrossFamily ? crossVerdict : model),
      compare: explicitModel || process.env.EVAL_MODEL_COMPARE?.trim() || (useCrossFamily ? crossRetentionProse : model),
      arc: explicitModel || process.env.EVAL_MODEL_ARC?.trim() || (useCrossFamily ? crossLogicArc : model),
    },
    agy: {
      command: overrides?.agyCommand?.trim() || process.env.EVAL_AGY_COMMAND?.trim() || "agy",
      timeoutMs: overrides?.timeoutMs ?? parseIntOr(process.env.EVAL_AGY_TIMEOUT_MS, 300_000),
      maxRetries: parseIntOr(process.env.EVAL_AGY_MAX_RETRIES, 1),
    },
    gemini: {
      apiKey: process.env.GEMINI_API_KEY?.trim() || "",
      baseUrl: (process.env.GEMINI_BASE_URL?.trim() || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, ""),
      timeoutMs: overrides?.timeoutMs ?? parseIntOr(process.env.GEMINI_TIMEOUT_MS, 180_000),
      maxRetries: parseIntOr(process.env.GEMINI_MAX_RETRIES, 2),
    },
  };
}
