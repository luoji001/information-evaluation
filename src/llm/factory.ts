import type { RuntimeLlmConfig } from "../config/loader.js";
import { AgyLlmClient } from "./agy.js";
import { GeminiLlmClient } from "./gemini.js";
import type { LlmClient } from "./types.js";

export function createLlmClient(config: RuntimeLlmConfig): LlmClient {
  if (config.provider === "gemini") {
    return new GeminiLlmClient(config.gemini);
  }
  return new AgyLlmClient(config.agy);
}
