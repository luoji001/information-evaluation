import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LlmUsage } from "../types.js";
import type { LlmClient, ModelInfo, StructuredGenerateInput, StructuredGenerateOutput } from "./types.js";

export const AGY_MAX_INLINE_PROMPT_BYTES = 150_000;
export const AGY_MAX_STREAM_MESSAGE_BYTES = 140_000;

const AGY_ISOLATED_SETTINGS = {
  agentMode: "",
  toolPermission: "request-review",
  allowNonWorkspaceAccess: false,
  permissions: {
    deny: [
      "command(*)",
      "read_file(*)",
      "write_file(*)",
      "read_url(*)",
      "execute_url(*)",
      "mcp(*)",
    ],
  },
};

interface AgyRawResultEnvelope {
  readonly status?: string;
  readonly response?: string;
  readonly error?: string;
  readonly structured_output?: unknown;
  readonly usage?: {
    readonly input_tokens?: number;
    readonly output_tokens?: number;
    readonly cache_read_tokens?: number;
    readonly total_tokens?: number;
  };
}

export interface AgyClientOptions {
  readonly command: string;
  readonly timeoutMs: number;
  readonly maxRetries: number;
}

function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r/g, "\n");
}

export function sanitizeSchemaForAgy(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    return { type: "object" };
  }
  const src = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  if (typeof src.type === "string") out.type = src.type;
  if (typeof src.description === "string") out.description = src.description;
  if (Array.isArray(src.enum)) out.enum = src.enum;
  if (Array.isArray(src.required)) {
    out.required = src.required.filter((k): k is string => typeof k === "string");
  }
  if (src.properties && typeof src.properties === "object" && !Array.isArray(src.properties)) {
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(src.properties as Record<string, unknown>)) {
      props[k] = sanitizeSchemaForAgy(v);
    }
    out.properties = props;
  }
  if (src.items && typeof src.items === "object" && !Array.isArray(src.items)) {
    out.items = sanitizeSchemaForAgy(src.items);
  }
  return out;
}

export function parseAgyModelsOutput(raw: string): ModelInfo[] {
  const cleaned = stripAnsi(raw);
  const seen = new Set<string>();
  const models: ModelInfo[] = [];
  for (const line of cleaned.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^([a-z0-9][a-z0-9._-]*)(?:\t+|\s{2,})(.+)$/i);
    if (!match) continue;
    const id = match[1]!.trim();
    const name = match[2]!.trim();
    if (!id || seen.has(id.toLowerCase())) continue;
    seen.add(id.toLowerCase());
    models.push({ id, name: name || id });
  }
  return models;
}

export function extractJsonObjectFromText(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("agy returned empty response where JSON object was required");
  }

  const tryParse = (candidate: string): Record<string, unknown> | undefined => {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // continue fallbacks
    }
    return undefined;
  };

  const direct = tryParse(trimmed);
  if (direct) return direct;

  const fences = [...trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  for (let i = fences.length - 1; i >= 0; i -= 1) {
    const parsed = tryParse(fences[i]![1]!.trim());
    if (parsed) return parsed;
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const parsed = tryParse(trimmed.slice(firstBrace, lastBrace + 1));
    if (parsed) return parsed;
  }

  throw new Error(`agy response was not a valid JSON object: ${trimmed.slice(0, 220)}`);
}

export function splitAgyPromptChunks(
  prompt: string,
  maxChunkBytes = AGY_MAX_STREAM_MESSAGE_BYTES,
): string[] {
  if (Buffer.byteLength(prompt, "utf-8") <= maxChunkBytes) {
    return [prompt];
  }
  const reserveBytes = 320;
  const budget = Math.max(1024, maxChunkBytes - reserveBytes);
  const rawParts: string[] = [];
  let current = "";
  let currentBytes = 0;

  for (const ch of prompt) {
    const chBytes = Buffer.byteLength(ch, "utf-8");
    if (currentBytes + chBytes > budget && current.length > 0) {
      const minCut = Math.floor(current.length * 0.85);
      const nl = current.lastIndexOf("\n");
      if (nl >= minCut && nl < current.length - 1) {
        rawParts.push(current.slice(0, nl + 1));
        current = current.slice(nl + 1) + ch;
        currentBytes = Buffer.byteLength(current, "utf-8");
      } else {
        rawParts.push(current);
        current = ch;
        currentBytes = chBytes;
      }
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current.length > 0) rawParts.push(current);

  const total = rawParts.length;
  return rawParts.map((part, idx) => {
    if (idx < total - 1) {
      return `[EVAL CONTEXT PART ${idx + 1}/${total} — INCOMPLETE PROMPT. Store verbatim and DO NOT answer yet. Reply ONLY: ACK]\n\n${part}`;
    }
    return `[EVAL CONTEXT PART ${total}/${total} — FINAL PART. Combine parts 1..${total} in order and now output ONLY the required JSON object.]\n\n${part}`;
  });
}

function formatAgyStructuredPrompt(systemPrompt: string, userPrompt: string, schema: Record<string, unknown>): string {
  return [
    "[EXECUTION MODE]",
    "You are acting strictly as a read-only novel evaluation judge backend. Do NOT invoke any CLI, shell, file, browser, or MCP tools. Output ONLY a single valid JSON object matching the required JSON Schema.",
    "[SYSTEM INSTRUCTIONS]",
    systemPrompt.trim(),
    "[EVALUATION INPUT]",
    userPrompt.trim(),
    "[REQUIRED JSON SCHEMA]",
    JSON.stringify(schema),
    "[RESPONSE PROTOCOL]",
    "Return ONLY raw JSON conforming strictly to the schema above. No markdown fences, no commentary outside JSON.",
  ].join("\n\n");
}

function normalizeUsage(
  raw: AgyRawResultEnvelope["usage"],
  model: string,
  durationMs: number,
): LlmUsage {
  const promptTokens = Number(raw?.input_tokens ?? 0) || 0;
  const completionTokens = Number(raw?.output_tokens ?? 0) || 0;
  const cacheReadTokens = Number(raw?.cache_read_tokens ?? 0) || 0;
  const totalTokens = Number(raw?.total_tokens ?? promptTokens + completionTokens) || promptTokens + completionTokens;
  return {
    promptTokens,
    completionTokens,
    totalTokens,
    cacheReadTokens,
    durationMs,
    model,
    provider: "agy",
  };
}

async function spawnAgyProcess(
  command: string,
  args: readonly string[],
  options: {
    readonly cwd?: string;
    readonly stdinText?: string;
    readonly timeoutMs: number;
    readonly signal?: AbortSignal;
    readonly onStdoutLine?: (line: string) => void;
  },
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> {
  options.signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args], {
      cwd: options.cwd,
      shell: false,
      stdio: [options.stdinText !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
      env: process.env,
    });

    let stdout = "";
    let stderr = "";
    let lineBuffer = "";
    let settled = false;
    let killEscalation: ReturnType<typeof setTimeout> | undefined;

    const terminateChild = () => {
      if (child.killed || child.exitCode !== null) return;
      child.kill("SIGTERM");
      killEscalation = setTimeout(() => {
        if (child.exitCode === null) child.kill("SIGKILL");
      }, 2_000);
      killEscalation.unref?.();
    };

    const cleanup = () => {
      clearTimeout(timeoutTimer);
      if (killEscalation) clearTimeout(killEscalation);
      options.signal?.removeEventListener("abort", onAbort);
    };

    const timeoutTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      terminateChild();
      cleanup();
      reject(new Error(`agy CLI timed out after ${options.timeoutMs}ms`));
    }, options.timeoutMs);
    timeoutTimer.unref?.();

    const onAbort = () => {
      if (settled) return;
      settled = true;
      terminateChild();
      cleanup();
      reject(options.signal?.reason instanceof Error ? options.signal.reason : new Error("agy CLI aborted"));
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });

    child.stdout?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf-8");
      stdout += text;
      if (options.onStdoutLine) {
        lineBuffer += text;
        let idx = lineBuffer.indexOf("\n");
        while (idx >= 0) {
          const line = lineBuffer.slice(0, idx).trim();
          lineBuffer = lineBuffer.slice(idx + 1);
          if (line) options.onStdoutLine(line);
          idx = lineBuffer.indexOf("\n");
        }
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf-8");
    });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      const enoent = (err as NodeJS.ErrnoException).code === "ENOENT";
      reject(
        new Error(
          enoent
            ? `agy CLI not found ("${command}"). Install Antigravity CLI and run 'agy login' first.`
            : `Failed to spawn agy CLI ("${command}"): ${err.message}`,
        ),
      );
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (options.onStdoutLine && lineBuffer.trim()) {
        options.onStdoutLine(lineBuffer.trim());
      }
      resolve({ stdout, stderr, exitCode: code });
    });

    if (options.stdinText !== undefined && child.stdin) {
      child.stdin.on("error", () => {});
      child.stdin.end(options.stdinText, "utf-8");
    }
  });
}

async function withIsolatedDir<T>(fn: (dir: string, settingsPath: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "novel-eval-agy-"));
  const settingsPath = join(dir, "settings.json");
  try {
    await writeFile(settingsPath, JSON.stringify(AGY_ISOLATED_SETTINGS), "utf-8");
    return await fn(dir, settingsPath);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

export class AgyLlmClient implements LlmClient {
  readonly provider = "agy" as const;

  constructor(private readonly opts: AgyClientOptions) {}

  async listModels(): Promise<ModelInfo[]> {
    const { stdout, stderr, exitCode } = await spawnAgyProcess(this.opts.command, ["models"], {
      timeoutMs: 20_000,
    });
    if (exitCode !== 0) {
      throw new Error(`agy models failed: ${stripAnsi(stderr || stdout).trim() || `exit ${exitCode}`}`);
    }
    return parseAgyModelsOutput(stdout);
  }

  private async runOnceRaw(
    model: string,
    prompt: string,
    schema: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ rawObj: Record<string, unknown>; usage: LlmUsage }> {
    const started = Date.now();
    const timeoutSec = Math.max(15, Math.ceil(this.opts.timeoutMs / 1000));
    const promptBytes = Buffer.byteLength(prompt, "utf-8");

    if (promptBytes > AGY_MAX_INLINE_PROMPT_BYTES) {
      return withIsolatedDir(async (dir, settingsPath) => {
        const chunks = splitAgyPromptChunks(prompt);
        const totalTurns = chunks.length;
        const stdinText =
          chunks.map((content) => JSON.stringify({ event: "user", message: { content } })).join("\n") + "\n";

        let accumulated = "";
        let completedTurns = 0;
        let failedTurn: AgyRawResultEnvelope | undefined;
        let finalResult: AgyRawResultEnvelope | undefined;

        const args = [
          "--model",
          model,
          "--disable-slash-commands",
          "--settings",
          settingsPath,
          "--input-format",
          "stream-json",
          "--output-format",
          "stream-json",
          "--print-timeout",
          `${timeoutSec}s`,
          "--no-server",
        ];

        const { stderr, exitCode } = await spawnAgyProcess(this.opts.command, args, {
          cwd: dir,
          stdinText,
          timeoutMs: this.opts.timeoutMs + 10_000,
          signal,
          onStdoutLine: (line) => {
            try {
              const parsed = JSON.parse(line) as Record<string, unknown>;
              if (parsed.event === "step_update" && parsed.step_update && typeof parsed.step_update === "object") {
                const step = parsed.step_update as Record<string, unknown>;
                if (
                  step.step_type === "agent_response" &&
                  typeof step.text_delta === "string" &&
                  completedTurns === totalTurns - 1
                ) {
                  accumulated += step.text_delta;
                }
              } else if (parsed.event === "result" && parsed.result && typeof parsed.result === "object") {
                const tr = parsed.result as AgyRawResultEnvelope;
                completedTurns += 1;
                finalResult = tr;
                if (tr.status !== "SUCCESS" && !failedTurn) failedTurn = tr;
              }
            } catch {
              // ignore non-json lines
            }
          },
        });

        if (failedTurn) {
          throw new Error(`agy stream failed (${failedTurn.status ?? "ERROR"}): ${failedTurn.error || stripAnsi(stderr).trim()}`);
        }
        if (!finalResult || finalResult.status !== "SUCCESS") {
          throw new Error(`agy stream returned no SUCCESS result (${stripAnsi(stderr).trim() || `exit ${exitCode}`})`);
        }
        const content = finalResult.response || accumulated;
        return {
          rawObj: extractJsonObjectFromText(content),
          usage: normalizeUsage(finalResult.usage, model, Date.now() - started),
        };
      });
    }

    return withIsolatedDir(async (dir, settingsPath) => {
      const schemaPath = join(dir, "schema.json");
      await writeFile(schemaPath, JSON.stringify(schema), "utf-8");

      const args = [
        "--model",
        model,
        "--disable-slash-commands",
        "--settings",
        settingsPath,
        "--output-format",
        "json",
        "--json-schema",
        schemaPath,
        "--print-timeout",
        `${timeoutSec}s`,
        "--no-server",
        `--print=${prompt}`,
      ];

      const { stdout, stderr, exitCode } = await spawnAgyProcess(this.opts.command, args, {
        cwd: dir,
        timeoutMs: this.opts.timeoutMs + 10_000,
        signal,
      });

      let envelope: AgyRawResultEnvelope | undefined;
      const lines = stdout
        .trim()
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        try {
          const parsed = JSON.parse(lines[i]!) as AgyRawResultEnvelope;
          if (parsed && typeof parsed === "object" && "status" in parsed) {
            envelope = parsed;
            break;
          }
        } catch {
          // continue
        }
      }

      if (!envelope) {
        throw new Error(
          `agy CLI returned invalid JSON envelope (${stripAnsi(stderr || stdout).trim() || `exit ${exitCode}`})`,
        );
      }
      if (envelope.status !== "SUCCESS") {
        throw new Error(`agy CLI failed (${envelope.status ?? "ERROR"}): ${envelope.error || stripAnsi(stderr).trim()}`);
      }

      const usage = normalizeUsage(envelope.usage, model, Date.now() - started);
      if (
        envelope.structured_output &&
        typeof envelope.structured_output === "object" &&
        !Array.isArray(envelope.structured_output)
      ) {
        return { rawObj: envelope.structured_output as Record<string, unknown>, usage };
      }
      if (typeof envelope.response === "string" && envelope.response.trim().length > 0) {
        return { rawObj: extractJsonObjectFromText(envelope.response), usage };
      }
      throw new Error("agy CLI succeeded without structured_output or JSON response");
    });
  }

  async generateStructured<T>(input: StructuredGenerateInput<T>): Promise<StructuredGenerateOutput<T>> {
    const cleanSchema = sanitizeSchemaForAgy(input.jsonSchema);
    const prompt = formatAgyStructuredPrompt(input.systemPrompt, input.userPrompt, cleanSchema);

    let lastError: unknown;
    const attempts = Math.max(1, this.opts.maxRetries + 1);
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const { rawObj, usage } = await this.runOnceRaw(input.model, prompt, cleanSchema, input.signal);
        const parsed = input.zodSchema.parse(rawObj);
        return { data: parsed, usage };
      } catch (err) {
        lastError = err;
        if (attempt < attempts && !input.signal?.aborted) {
          await new Promise((r) => setTimeout(r, 1200 * attempt));
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }
}
