# information-evaluation

独立第三方中文连载小说评测 Harness（纯 CLI，无 Web 端），用于从**读者追读吸引力、逻辑与长篇连续性、文采与深层去 AI 味、客观可读性**四个维度验收小说单章与整书质量，并支持改稿前后正反双序盲评。

- **技术栈**：Node.js >= 22 / TypeScript / pnpm / Zod / Vitest
- **默认裁判通道**：本机已登录的 `agy` CLI（与 `information-novle-harness/novels/inkos.json` 一致，默认模型 `gemini-4-neon-high`），同时内置 `--provider gemini` 直连 Google Gemini 原生 REST API。
- **双输入适配**：既可直接读取 InkOS `works/<bookId>/source/`（自动加载前情摘要、前置状态快照、角色卡、伏笔清单、书规与 `.versions/` 历史修订），也支持任意独立 `.md/.txt` 单章或章节目录。

---

## 快速开始

```bash
pnpm install
cp .env.example .env   # 默认 agy 通道无需额外填 API Key；切 gemini REST 时填 GEMINI_API_KEY
```

### 1. 查看本地可用书籍 / 模型 / 题材档位

```bash
pnpm eval books
pnpm eval models
pnpm eval profiles
```

### 2. 单章质量验收

```bash
# 仅跑 L1 确定性代码机审（0 Token，秒出结果）
pnpm eval chapter --book 高墙与蜂群 --chapter 5 --l1-only

# 完整评测（L1 机审 + L2 四 Pass 独立深评 + 证据核实 + 门禁裁决）
pnpm eval chapter --book 高墙与蜂群 --chapter 5

# 评测任意独立文件
pnpm eval chapter --file ./draft.md --profile tomato-scifi

# 临时切模型、启用跨家族交叉裁判，或切 Google Gemini 原生 API
pnpm eval chapter --book 高墙与蜂群 --chapter 5 --preset cross-family
pnpm eval chapter --book 大景第一县令 --chapter 1 --model gemini-4-neon-medium
pnpm eval chapter --book 大景第一县令 --chapter 1 --provider gemini --model gemini-2.5-pro
```

### 3. 改稿前后双盲对比（AB + BA 消除位置偏置）

```bash
# 自动对比 InkOS 章节的最近历史修订快照（V1）与当前定稿（V2）
pnpm eval compare --book 高墙与蜂群 --chapter 1

# 手动指定两个文件对比
pnpm eval compare --v1 ./v1.md --v2 ./v2.md --profile tomato-lishi
```

### 4. 区间弧光健康体检（写前纠偏）

```bash
# 仅跑 L1 跨章疲劳与角色/伏笔离线仪表盘（0 Token）
pnpm eval arc --book 高墙与蜂群 --window 6 --l1-only

# 完整区间弧光体检（L1 疲劳仪表盘 + 1 次首席主编 Pass，自动同步 arc-steering-latest.md）
pnpm eval arc --book 高墙与蜂群 --window 6 --model gemini-4-neon-high
```

### 5. 整书/区间批量体检与增量复用

```bash
pnpm eval book --book 高墙与蜂群 --from 1 --to 17 --l1-only
# 增量体检：正文未变的章节直接复用已同步缓存（0 Token），只重评变更章并刷新最新弧光体检
pnpm eval book --book 高墙与蜂群 --from 1 --to 17 --incremental
# 0 Token 从已有 chapters/*.json 立即汇总刷新 book-latest.{json,md}
pnpm eval rollup --book 高墙与蜂群
# 跳过末尾自动区间弧光体检时加 --no-arc
```

### 6. Golden 基准样本自检校准

```bash
# 运行内置 L1 回归校准集（验证好/差样章分差与必检规则召回）
pnpm eval calibrate --l1-only
```

---

## 评测架构与门禁退出码

1. **L1 确定性代码机审（0 Token）**：字数窗、手机端段落墙、对话占比、十维去 AI 味（含对白机械度与 2026 新式清单播报/机械报时/模板明喻/对白长公文标题检测）、章内/跨章 8-gram 复读注水、占位符/截断/脱敏禁词扫描，以及**跨章疲劳与失衡分析（通用爽文套路簇冷却 + 过滤全书人名/地名/残词后的动态高频具象词提取 + 主要角色离线/活跃伏笔停滞仪表盘）**。
2. **L2 四 Pass 独立裁判（写评分离 + 双边原文引用强校验 + 支持 `--preset cross-family` 跨家族交叉裁判）**：
   - `Pass 1`：读者追读吸引力（开篇前 300 字 Hook / 中段推进 / 爽点波峰 / 末 200 字断章钩子 / **跨章新鲜度与结构变奏 `freshnessAndVariation`**）
   - `Pass 2`：逻辑与长篇连续性（章内因果 / 人物动机 / 跨章设定状态核查 / 智商与主角代价真实度；确凿硬物理穿帮与反派无动机降智定级 `severe` 阻断；跨章吃书支持 `contextQuote` 双边原文核实）
   - `Pass 3`：文采与深层去 AI 味（画面感 / 对白鲜活度与配角去工具人 / 节奏张力 / 主角温度与冷却意象防复读）
   - `Pass 4`：总编裁决（Top 1–3 必改处方 + 强制锁定必须保留的亮点基因清单）
   - **区间弧光体检 Pass（`eval arc` / `eval book`）**：仅耗 1 次 LLM 调用，汇总窗口章节摘要、**各章首尾原文采样**、L1 疲劳仪表盘、伏笔池与未来卷纲，产出面向下一阶段的写前规划纠偏单。
   - 所有模型引用的 `quote`（及 Pass 2 跨章 `contextQuote`）均经代码回溯校验原文，标注 `quoteVerified`，杜绝幻觉指控；门禁同时约束严重问题数、中度问题累计上限、严重超字数与 L1 门禁一致性。
3. **双份落盘（历史归档 + InkOS 写作侧固定出口）**：
   - 历史归档：每次运行自动保存至 `runs/<runId>/result.json` 与 `runs/<runId>/report.md`。
   - 写作侧固定同步出口（评测 InkOS `--book` 时默认开启，可用 `--no-sync` 关闭）：同步镜像到 `<inkosDir>/.inkos/evaluations/<bookId>/`（已被 `.gitignore` 忽略，不触碰 `works/<bookId>/source/` 版本追踪），包含：
     - `book-latest.json` / `book-latest.md`（整书最新结果）
     - `arc-latest.json` / `arc-latest.md`（区间弧光体检最新完整报告）
     - `arc-steering-latest.md`（专供写作侧规划器写前读取的精简纠偏单：必须保持亮点 + 冷却禁用清单 + 角色/伏笔召回 + 下 1–3 章强制变奏指令）
     - `cooldown-motifs.json`（机器可读的跨章冷却意象与失衡数据）
     - `chapters/<000N>.json` / `<000N>.md`（每章最新完整验收）
     - `chapters/<000N>.revise-brief.md`（专供 `inkos revise` / 写作 Agent 直接读取的精简改稿单：门禁结论 + Top 必改项 + L1 硬门槛 + 冷却替换提示 + 必须保留的亮点）
     - `comparisons/<000N>-latest.{json,md}`（双盲改稿对比最新结果）
   - 已有历史 run 也可随时补同步：`pnpm eval sync --run <runId>`。
4. **门禁退出码（`eval chapter`）**：
   - `0` = `PASS`
   - `2` = `REVISE`
   - `3` = `REJECT`
   - `1` = 运行异常

---

## 开发与测试

```bash
pnpm typecheck
pnpm test
pnpm build
```
