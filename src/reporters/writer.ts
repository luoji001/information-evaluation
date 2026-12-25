import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { REPO_ROOT } from "../config/loader.js";

export function writeRunArtifacts(options: {
  readonly runId: string;
  readonly jsonPayload: unknown;
  readonly markdown: string;
  readonly outDir?: string;
}): { dir: string; jsonPath: string; mdPath: string } {
  const baseDir = options.outDir ? resolve(options.outDir) : join(REPO_ROOT, "runs");
  const dir = join(baseDir, options.runId);
  mkdirSync(dir, { recursive: true });

  const jsonPath = join(dir, "result.json");
  const mdPath = join(dir, "report.md");

  writeFileSync(jsonPath, JSON.stringify(options.jsonPayload, null, 2) + "\n", "utf-8");
  writeFileSync(mdPath, options.markdown, "utf-8");

  return { dir, jsonPath, mdPath };
}
