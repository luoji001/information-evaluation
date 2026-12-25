# Golden 校准样本集

这里用于存放你人工标定过的“标杆好章”和“典型差章”（如追读感极强 / 明显水文 / 逻辑穿帮 / AI 味过重），以便在调整 `config/rubrics/*.json` 权重或 `config/lexicons/zh-noai.json` 词库后回归验证，确保 Harness 的打分与你的真实阅读手感保持一致。

## 推荐存放结构

```text
datasets/golden/
├── manifest.json          # 样本列表、人工预期结论（PASS/REVISE/REJECT）与备注
├── good-scifi-01.md
└── bad-slop-01.md
```

示例回归用法：

```bash
pnpm eval chapter --file datasets/golden/good-scifi-01.md --profile tomato-scifi
```
