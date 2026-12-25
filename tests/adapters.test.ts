import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  listInkosBooks,
  listInkosChapterRevisions,
  loadInkosChapter,
  resolveInkosWorkSourceDir,
  stripChapterMarkdownHeader,
} from "../src/adapters/inkos.js";
import { loadStandaloneFile } from "../src/adapters/standalone.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("Adapters", () => {
  it("strips YAML frontmatter and H1 title cleanly", () => {
    const raw = `---\ntitle: test\n---\n\n# 第一章 破局\n\n正文第一段。\n\n正文第二段。`;
    const res = stripChapterMarkdownHeader(raw);
    expect(res.title).toBe("第一章 破局");
    expect(res.body).toBe("正文第一段。\n\n正文第二段。");
  });

  it("loads InkOS book chapter, prior snapshot state, summaries, and revisions without future leakage", () => {
    const root = mkdtempSync(join(tmpdir(), "eval-inkos-test-"));
    tempDirs.push(root);
    const source = join(root, "works", "测试科幻", "source");
    mkdirSync(join(source, "chapters", ".versions", "0002"), { recursive: true });
    mkdirSync(join(source, "story", "state"), { recursive: true });
    mkdirSync(join(source, "story", "snapshots", "1"), { recursive: true });

    writeFileSync(
      join(source, "book.json"),
      JSON.stringify({ id: "测试科幻", title: "测试科幻", genre: "近未来硬核科幻", minChapterLength: 2400, maxChapterLength: 3300 }),
    );
    writeFileSync(join(source, "chapters", "0001_开局.md"), "# 第1章 开局\n\n第一章正文内容。");
    writeFileSync(join(source, "chapters", "0002_反转.md"), "# 第2章 反转\n\n第二章正文内容。");
    writeFileSync(join(source, "chapters", ".versions", "0002", "rev1.md"), "# 第2章 反转\n\n旧版第二章。");
    writeFileSync(join(source, "story", "snapshots", "1", "current_state.md"), "第1章结束状态");
    writeFileSync(join(source, "story", "current_state.md"), "第2章未来状态（不应泄漏）");
    writeFileSync(
      join(source, "story", "state", "chapter_summaries.json"),
      JSON.stringify([
        { chapter: 1, title: "开局", events: "事件1" },
        { chapter: 2, title: "反转", events: "事件2（不应作为前情）" },
      ]),
    );

    expect(listInkosBooks(root)).toEqual(["测试科幻"]);
    const loaded = loadInkosChapter({ inkosDir: root, bookId: "测试科幻", chapterNumber: 2 });
    expect(loaded.meta.chapterTitle).toBe("第2章 反转");
    expect(loaded.storyContext?.currentState).toBe("第1章结束状态");
    expect(loaded.storyContext?.previousSummaries).toHaveLength(1);
    expect(loaded.storyContext?.previousSummaries[0]).toContain("事件1");
    expect(loaded.storyContext?.previousChapters).toHaveLength(1);

    const revs = listInkosChapterRevisions(resolveInkosWorkSourceDir(root, "测试科幻"), 2);
    expect(revs).toHaveLength(1);
  });

  it("loads standalone markdown file", () => {
    const root = mkdtempSync(join(tmpdir(), "eval-standalone-test-"));
    tempDirs.push(root);
    const filePath = join(root, "0003_惊变.md");
    writeFileSync(filePath, "# 第3章 惊变\n\n雨夜惊雷。");

    const loaded = loadStandaloneFile({ filePath, genre: "历史架空" });
    expect(loaded.meta.chapterNumber).toBe(3);
    expect(loaded.meta.chapterTitle).toBe("第3章 惊变");
    expect(loaded.content).toBe("雨夜惊雷。");
  });
});
