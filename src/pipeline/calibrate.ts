import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { loadStandaloneFile } from "../adapters/standalone.js";
import {
  loadFatigueLexicon,
  loadNoAiLexicon,
  loadRubricProfile,
  type RuntimeLlmConfig,
} from "../config/loader.js";
import type { LlmClient } from "../llm/types.js";
import { VerdictStatusSchema, type ChapterEvaluationResult } from "../types.js";
import { evaluateChapter } from "./evaluate-chapter.js";

const GoldenSampleSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  file: z.string().min(1),
  profile: z.string().default("auto"),
  genre: z.string().optional(),
  allowedStatuses: z.array(VerdictStatusSchema).optional(),
  minScore: z.number().min(0).max(10).optional(),
  maxScore: z.number().min(0).max(10).optional(),
  mustDetectCodes: z.array(z.string()).optional(),
  mustNotDetectCodes: z.array(z.string()).optional(),
});

const GoldenOrderAssertionSchema = z.object({
  higherId: z.string().min(1),
  lowerId: z.string().min(1),
  minGap: z.number().min(0).default(0.8),
});

const GoldenManifestSchema = z.object({
  version: z.string().default("1.0.0"),
  description: z.string().optional(),
  samples: z.array(GoldenSampleSchema).min(1),
  orderAssertions: z.array(GoldenOrderAssertionSchema).default([]),
});

export type GoldenManifest = z.infer<typeof GoldenManifestSchema>;

export interface CalibrationSampleCheck {
  readonly id: string;
  readonly label: string;
  readonly passed: boolean;
  readonly status: ChapterEvaluationResult["verdict"]["status"];
  readonly overallScore: number;
  readonly l1Score: number;
  readonly noaiScore: number;
  readonly detectedCodes: readonly string[];
  readonly failures: readonly string[];
}

export interface CalibrationOrderCheck {
  readonly higherId: string;
  readonly lowerId: string;
  readonly higherScore: number;
  readonly lowerScore: number;
  readonly actualGap: number;
  readonly minGap: number;
  readonly passed: boolean;
}

export interface CalibrationReport {
  readonly manifestPath: string;
  readonly mode: "full" | "l1-only";
  readonly passed: boolean;
  readonly sampleChecks: readonly CalibrationSampleCheck[];
  readonly orderChecks: readonly CalibrationOrderCheck[];
  readonly scoreSpread: number;
}

export function loadGoldenManifest(manifestPath: string): GoldenManifest {
  const abs = resolve(manifestPath);
  if (!existsSync(abs)) {
    throw new Error(`Golden calibration manifest not found: ${abs}`);
  }
  const raw = JSON.parse(readFileSync(abs, "utf-8")) as unknown;
  return GoldenManifestSchema.parse(raw);
}

export async function runCalibration(options: {
  readonly manifestPath: string;
  readonly mode: "full" | "l1-only";
  readonly client?: LlmClient;
  readonly llmConfig?: RuntimeLlmConfig;
  readonly concurrency?: number;
  readonly onProgress?: (stage: string) => void;
  readonly signal?: AbortSignal;
}): Promise<CalibrationReport> {
  const absManifest = resolve(options.manifestPath);
  const manifestDir = dirname(absManifest);
  const manifest = loadGoldenManifest(absManifest);
  const lexicon = loadNoAiLexicon();
  const fatigueLexicon = loadFatigueLexicon();

  const scoreById = new Map<string, number>();
  const sampleChecks: CalibrationSampleCheck[] = [];

  for (let i = 0; i < manifest.samples.length; i += 1) {
    const sample = manifest.samples[i]!;
    const filePath = resolve(manifestDir, sample.file);
    options.onProgress?.(`[${i + 1}/${manifest.samples.length}] 校准样本 ${sample.id} (${sample.label})`);

    const loaded = loadStandaloneFile({
      filePath,
      genre: sample.genre,
      bookTitle: `Golden:${sample.id}`,
    });
    const profile = loadRubricProfile(sample.profile, sample.genre ?? loaded.meta.genre);
    const res = await evaluateChapter({
      chapter: loaded,
      profile,
      lexicon,
      fatigueLexicon,
      mode: options.mode,
      client: options.client,
      llmConfig: options.llmConfig,
      concurrency: options.concurrency,
      signal: options.signal,
    });

    const detectedCodes = res.l1.issues.map((iss) => iss.code);
    const failures: string[] = [];

    if (sample.allowedStatuses && !sample.allowedStatuses.includes(res.verdict.status)) {
      failures.push(`状态 ${res.verdict.status} 不在预期 [${sample.allowedStatuses.join("/")}]`);
    }
    if (sample.minScore !== undefined && res.verdict.overallScore < sample.minScore) {
      failures.push(`得分 ${res.verdict.overallScore} < 预期下限 ${sample.minScore}`);
    }
    if (sample.maxScore !== undefined && res.verdict.overallScore > sample.maxScore) {
      failures.push(`得分 ${res.verdict.overallScore} > 预期上限 ${sample.maxScore}`);
    }
    for (const code of sample.mustDetectCodes ?? []) {
      if (!detectedCodes.includes(code)) {
        failures.push(`漏检必报规则 \`${code}\``);
      }
    }
    for (const code of sample.mustNotDetectCodes ?? []) {
      if (detectedCodes.includes(code)) {
        failures.push(`误报禁报规则 \`${code}\``);
      }
    }

    scoreById.set(sample.id, res.verdict.overallScore);
    sampleChecks.push({
      id: sample.id,
      label: sample.label,
      passed: failures.length === 0,
      status: res.verdict.status,
      overallScore: res.verdict.overallScore,
      l1Score: res.l1.score,
      noaiScore: res.l1.noai.totalScore,
      detectedCodes,
      failures,
    });
  }

  const orderChecks: CalibrationOrderCheck[] = [];
  for (const rule of manifest.orderAssertions) {
    const high = scoreById.get(rule.higherId);
    const low = scoreById.get(rule.lowerId);
    if (high === undefined || low === undefined) {
      orderChecks.push({
        higherId: rule.higherId,
        lowerId: rule.lowerId,
        higherScore: high ?? -1,
        lowerScore: low ?? -1,
        actualGap: -99,
        minGap: rule.minGap,
        passed: false,
      });
      continue;
    }
    const gap = Math.round((high - low) * 100) / 100;
    orderChecks.push({
      higherId: rule.higherId,
      lowerId: rule.lowerId,
      higherScore: high,
      lowerScore: low,
      actualGap: gap,
      minGap: rule.minGap,
      passed: gap >= rule.minGap,
    });
  }

  const allScores = Array.from(scoreById.values());
  const scoreSpread =
    allScores.length >= 2
      ? Math.round((Math.max(...allScores) - Math.min(...allScores)) * 100) / 100
      : 0;

  const passed =
    sampleChecks.every((c) => c.passed) && orderChecks.every((c) => c.passed);

  return {
    manifestPath: absManifest,
    mode: options.mode,
    passed,
    sampleChecks,
    orderChecks,
    scoreSpread,
  };
}
