import type { LlmUsage } from "../types.js";
import { extractJsonObjectFromText, sanitizeSchemaForAgy } from "./agy.js";
import type { LlmClient, ModelInfo, StructuredGenerateInput, StructuredGenerateOutput } from "./types.js";

export interface GeminiClientOptions {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly maxRetries: number;
}

interface GeminiApiResponse {
  readonly candidates?: Array<{
    readonly content?: {
      readonly parts?: Array<{ readonly text?: string }>;
    };
  }>;
  readonly usageMetadata?: {
    readonly promptTokenCount?: number;
    readonly candidatesTokenCount?: number;
    readonly totalTokenCount?: number;
    readonly cachedContentTokenCount?: number;
  };
  readonly error?: {
    readonly message?: string;
    readonly code?: number;
  };
}

export class GeminiLlmClient implements LlmClient {
  readonly provider = "gemini" as const;

  constructor(private readonly opts: GeminiClientOptions) {}

  async listModels(): Promise<ModelInfo[]> {
    if (!this.opts.apiKey) {
      return [
        { id: "gemini-2.5-pro", name: "Gemini 2.5 Pro (set GEMINI_API_KEY to probe live)" },
        { id: "gemini-2.5-flash", name: "Gemini 2.5 Flash" },
        { id: "gemini-3.1-pro-preview", name: "Gemini 3.1 Pro Preview" },
      ];
    }
    const url = `${this.opts.baseUrl}/models?key=${encodeURIComponent(this.opts.apiKey)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) {
      throw new Error(`Gemini listModels failed: HTTP ${res.status}`);
    }
    const body = (await res.json()) as { models?: Array<{ name?: string; displayName?: string }> };
    return (body.models ?? [])
      .map((m) => ({
        id: (m.name ?? "").replace(/^models\//, ""),
        name: m.displayName ?? m.name ?? "",
      }))
      .filter((m) => m.id.startsWith("gemini"));
  }

  async generateStructured<T>(input: StructuredGenerateInput<T>): Promise<StructuredGenerateOutput<T>> {
    if (!this.opts.apiKey) {
      throw new Error("GEMINI_API_KEY is required when using --provider gemini.");
    }

    const cleanSchema = sanitizeSchemaForAgy(input.jsonSchema);
    const url = `${this.opts.baseUrl}/models/${encodeURIComponent(input.model)}:generateContent?key=${encodeURIComponent(this.opts.apiKey)}`;

    const payload = {
      systemInstruction: {
        parts: [{ text: input.systemPrompt }],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: input.userPrompt }],
        },
      ],
      generationConfig: {
        temperature: input.temperature ?? 0.2,
        responseMimeType: "application/json",
        responseSchema: cleanSchema,
      },
    };

    let lastError: unknown;
    const attempts = Math.max(1, this.opts.maxRetries + 1);
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const started = Date.now();
      const timeoutSignal = AbortSignal.timeout(this.opts.timeoutMs);
      const signal = input.signal
        ? AbortSignal.any([input.signal, timeoutSignal])
        : timeoutSignal;

      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal,
        });
        const body = (await res.json()) as GeminiApiResponse;
        if (!res.ok) {
          throw new Error(`Gemini API HTTP ${res.status}: ${body.error?.message ?? "unknown error"}`);
        }

        const text = (body.candidates?.[0]?.content?.parts ?? [])
          .map((p) => p.text ?? "")
          .join("")
          .trim();
        if (!text) {
          throw new Error("Gemini API returned empty content");
        }

        const rawObj = extractJsonObjectFromText(text);
        const parsed = input.zodSchema.parse(rawObj);
        const um = body.usageMetadata;
        const promptTokens = Number(um?.promptTokenCount ?? 0) || 0;
        const completionTokens = Number(um?.candidatesTokenCount ?? 0) || 0;
        const cacheReadTokens = Number(um?.cachedContentTokenCount ?? 0) || 0;
        const totalTokens = Number(um?.totalTokenCount ?? promptTokens + completionTokens) || promptTokens + completionTokens;

        const usage: LlmUsage = {
          promptTokens,
          completionTokens,
          totalTokens,
          cacheReadTokens,
          durationMs: Date.now() - started,
          model: input.model,
          provider: "gemini",
        };
        return { data: parsed, usage };
      } catch (err) {
        lastError = err;
        if (attempt < attempts && !input.signal?.aborted) {
          await new Promise((r) => setTimeout(r, 1500 * attempt));
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }
}
