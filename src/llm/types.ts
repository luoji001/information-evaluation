import type { z } from "zod";
import type { LlmUsage, ProviderName } from "../types.js";

export interface StructuredGenerateInput<T> {
  readonly model: string;
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly jsonSchema: Record<string, unknown>;
  readonly zodSchema: z.ZodType<T>;
  readonly temperature?: number;
  readonly signal?: AbortSignal;
}

export interface StructuredGenerateOutput<T> {
  readonly data: T;
  readonly usage: LlmUsage;
}

export interface ModelInfo {
  readonly id: string;
  readonly name: string;
}

export interface LlmClient {
  readonly provider: ProviderName;
  generateStructured<T>(input: StructuredGenerateInput<T>): Promise<StructuredGenerateOutput<T>>;
  listModels(): Promise<ModelInfo[]>;
}
