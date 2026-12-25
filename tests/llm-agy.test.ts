import { describe, expect, it } from "vitest";
import {
  extractJsonObjectFromText,
  parseAgyModelsOutput,
  sanitizeSchemaForAgy,
  splitAgyPromptChunks,
} from "../src/llm/agy.js";

describe("agy CLI transport helpers", () => {
  it("parses agy models output with ANSI spinner noise", () => {
    const sample = `\r\x1b[32m⠋ Fetching...\x1b[0m\ngemini-4-neon-high            Gemini Neon (High)\ngemini-4-neon-medium          Gemini Neon (Medium)\nclaude-sonnet-5-5-medium      Claude Sonnet 5.5 (Medium)\n`;
    const models = parseAgyModelsOutput(sample);
    expect(models.map((m) => m.id)).toEqual([
      "gemini-4-neon-high",
      "gemini-4-neon-medium",
      "claude-sonnet-5-5-medium",
    ]);
  });

  it("extracts JSON objects from raw text, fenced blocks, and prose-wrapped output", () => {
    expect(extractJsonObjectFromText('{"a":1}')).toEqual({ a: 1 });
    expect(extractJsonObjectFromText('结果如下：\n```json\n{"score": 8.5}\n```')).toEqual({ score: 8.5 });
    expect(extractJsonObjectFromText('prefix {"winner":"A"} suffix')).toEqual({ winner: "A" });
  });

  it("splits oversized prompts cleanly into sequential chunks", () => {
    const longLine = "中文测试段落内容用来验证分块逻辑。\n".repeat(120);
    const chunks = splitAgyPromptChunks(longLine, 2000);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]).toContain("INCOMPLETE PROMPT");
    expect(chunks[chunks.length - 1]).toContain("FINAL PART");
  });

  it("sanitizes JSON schema to remove unsupported keywords", () => {
    const sanitized = sanitizeSchemaForAgy({
      type: "object",
      additionalProperties: false,
      properties: {
        score: { type: "number", minimum: 0, maximum: 10, description: "分值" },
      },
      required: ["score"],
    });
    expect("additionalProperties" in sanitized).toBe(false);
    expect(sanitized.required).toEqual(["score"]);
  });
});
