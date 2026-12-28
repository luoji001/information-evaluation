import { createHash, randomBytes } from "node:crypto";
import { runL1Analysis } from "../analyzers/index.js";
import { loadFatigueLexicon, type RuntimeLlmConfig } from "../config/loader.js";
import { runL2Judges } from "../judges/runner.js";
import type { LlmClient } from "../llm/types.js";
import type { ChapterEvaluationResult, FatigueLexicon, LoadedChapter, NoAiLexicon, RubricProfile } from "../types.js";
import { computeFinalVerdict } from "./verdict.js";

export function computeContentSha256(content: string): string {
  return createHash("sha256").update(content.replace(/\r\n/g, "\n").trim(), "utf-8").digest("hex");
}

export function computeRubricFingerprint(
  profile: RubricProfile,
  lexicon: NoAiLexicon,
  mode: "full" | "l1-only",
): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        mode,
        profileId: profile.id,
        narrativeStyle: profile.narrativeStyle ?? "commercial-serial",
        weights: profile.weights,
        thresholds: profile.thresholds,
        lexiconOverrides: profile.lexiconOverrides,
        lexiconVersion: lexicon.version,
      }),
    )
    .digest("hex")
    .slice(0, 16);
}

export function createRunId(prefix: string): string {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    "-",
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0"),
  ].join("");
  const rand = randomBytes(3).toString("hex");
  return `${prefix}-${stamp}-${rand}`;
}

export async function evaluateChapter(options: {
  readonly chapter: LoadedChapter;
  readonly profile: RubricProfile;
  readonly lexicon: NoAiLexicon;
  readonly fatigueLexicon?: FatigueLexicon;
  readonly mode: "full" | "l1-only";
  readonly client?: LlmClient;
  readonly llmConfig?: RuntimeLlmConfig;
  readonly concurrency?: number;
  readonly extraForbiddenTerms?: readonly string[];
  readonly onProgress?: (stage: string) => void;
  readonly signal?: AbortSignal;
}): Promise<ChapterEvaluationResult> {
  const { chapter, profile, lexicon, mode, onProgress } = options;
  const fatigueLexicon = options.fatigueLexicon ?? loadFatigueLexicon();
  const runId = createRunId("chapter");
  const createdAt = new Date().toISOString();
  const contentSha256 = computeContentSha256(chapter.content);
  const rubricFingerprint = computeRubricFingerprint(profile, lexicon, mode);

  onProgress?.("L1: 确定性机审（可读性 / 去AI味 / 复读 / 规则 / 跨章疲劳）");
  const l1 = runL1Analysis({
    chapter,
    profile,
    lexicon,
    fatigueLexicon,
    extraForbiddenTerms: options.extraForbiddenTerms,
  });

  let l2;
  if (mode === "full") {
    if (!options.client || !options.llmConfig) {
      throw new Error("LLM client and config are required for full evaluation mode");
    }
    l2 = await runL2Judges({
      client: options.client,
      llmConfig: options.llmConfig,
      chapter,
      profile,
      l1,
      concurrency: options.concurrency,
      onProgress,
      signal: options.signal,
    });
  }

  const verdict = computeFinalVerdict({ profile, l1, l2 });

  return {
    runId,
    createdAt,
    mode,
    profileId: profile.id,
    profileName: profile.name,
    contentSha256,
    rubricFingerprint,
    chapter: chapter.meta,
    l1,
    l2,
    verdict,
  };
}
