import type { RuntimeLlmConfig } from "../config/loader.js";
import type { LlmClient } from "../llm/types.js";
import type { L1Report, L2Report, LlmUsage, LoadedChapter, RubricProfile } from "../types.js";
import { verifyL2Evidence } from "./evidence.js";
import {
  buildEditorialPrompt,
  buildLogicPrompt,
  buildProsePrompt,
  buildRetentionPrompt,
} from "./prompts.js";
import {
  EDITORIAL_JSON_SCHEMA,
  EditorialVerdictPassSchema,
  LOGIC_JSON_SCHEMA,
  LogicPassSchema,
  PROSE_JSON_SCHEMA,
  ProsePassSchema,
  RETENTION_JSON_SCHEMA,
  RetentionPassSchema,
} from "./schemas.js";

export interface RunL2Options {
  readonly client: LlmClient;
  readonly llmConfig: RuntimeLlmConfig;
  readonly chapter: LoadedChapter;
  readonly profile: RubricProfile;
  readonly l1: L1Report;
  readonly concurrency?: number;
  readonly onProgress?: (stage: string) => void;
  readonly signal?: AbortSignal;
}

export async function runL2Judges(options: RunL2Options): Promise<L2Report> {
  const { client, llmConfig, chapter, profile, l1, onProgress, signal } = options;
  const concurrency = options.concurrency ?? (client.provider === "agy" ? 1 : 3);

  const runRetention = async () => {
    onProgress?.(`Pass 1/4: 读者追读吸引力 (${llmConfig.passModels.retention})`);
    const { systemPrompt, userPrompt } = buildRetentionPrompt(chapter, profile, l1);
    return client.generateStructured({
      model: llmConfig.passModels.retention,
      systemPrompt,
      userPrompt,
      jsonSchema: RETENTION_JSON_SCHEMA,
      zodSchema: RetentionPassSchema,
      temperature: 0.2,
      signal,
    });
  };

  const runLogic = async () => {
    onProgress?.(`Pass 2/4: 逻辑与连续性 (${llmConfig.passModels.logic})`);
    const { systemPrompt, userPrompt } = buildLogicPrompt(chapter, profile);
    return client.generateStructured({
      model: llmConfig.passModels.logic,
      systemPrompt,
      userPrompt,
      jsonSchema: LOGIC_JSON_SCHEMA,
      zodSchema: LogicPassSchema,
      temperature: 0.15,
      signal,
    });
  };

  const runProse = async () => {
    onProgress?.(`Pass 3/4: 文采与去AI味 (${llmConfig.passModels.prose})`);
    const { systemPrompt, userPrompt } = buildProsePrompt(chapter, profile, l1);
    return client.generateStructured({
      model: llmConfig.passModels.prose,
      systemPrompt,
      userPrompt,
      jsonSchema: PROSE_JSON_SCHEMA,
      zodSchema: ProsePassSchema,
      temperature: 0.2,
      signal,
    });
  };

  let retentionOut;
  let logicOut;
  let proseOut;

  if (concurrency >= 3) {
    [retentionOut, logicOut, proseOut] = await Promise.all([runRetention(), runLogic(), runProse()]);
  } else if (concurrency === 2) {
    [retentionOut, logicOut] = await Promise.all([runRetention(), runLogic()]);
    proseOut = await runProse();
  } else {
    retentionOut = await runRetention();
    logicOut = await runLogic();
    proseOut = await runProse();
  }

  onProgress?.(`Pass 4/4: 总编裁决与改稿处方 (${llmConfig.passModels.verdict})`);
  const editorialPrompt = buildEditorialPrompt({
    chapter,
    profile,
    l1,
    retention: retentionOut.data,
    logic: logicOut.data,
    prose: proseOut.data,
  });

  const editorialOut = await client.generateStructured({
    model: llmConfig.passModels.verdict,
    systemPrompt: editorialPrompt.systemPrompt,
    userPrompt: editorialPrompt.userPrompt,
    jsonSchema: EDITORIAL_JSON_SCHEMA,
    zodSchema: EditorialVerdictPassSchema,
    temperature: 0.2,
    signal,
  });

  const ctx = chapter.storyContext;
  const priorContextText = ctx
    ? [
        ctx.bookRules,
        ctx.currentState,
        ctx.pendingHooks,
        ctx.roleCards,
        ...ctx.previousSummaries,
        ...(ctx.previousChapters?.map((p) => p.content) ?? []),
      ]
        .filter(Boolean)
        .join("\n\n")
    : undefined;

  const verified = verifyL2Evidence({
    chapterText: chapter.content,
    priorContextText,
    retention: retentionOut.data,
    logic: logicOut.data,
    prose: proseOut.data,
    editorial: editorialOut.data,
  });

  const usageByPass: Record<string, LlmUsage> = {
    retention: retentionOut.usage,
    logic: logicOut.usage,
    prose: proseOut.usage,
    editorial: editorialOut.usage,
  };

  const allUsages = Object.values(usageByPass);
  const totalUsage = {
    promptTokens: allUsages.reduce((a, u) => a + u.promptTokens, 0),
    completionTokens: allUsages.reduce((a, u) => a + u.completionTokens, 0),
    totalTokens: allUsages.reduce((a, u) => a + u.totalTokens, 0),
    durationMs: allUsages.reduce((a, u) => a + u.durationMs, 0),
  };

  return {
    retention: verified.retention,
    logic: verified.logic,
    prose: verified.prose,
    editorial: verified.editorial,
    evidenceStats: verified.evidenceStats,
    usageByPass,
    totalUsage,
  };
}
