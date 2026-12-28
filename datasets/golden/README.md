# Golden 校准样本集

这里用于存放标杆好章与反面坏章，通过 `pnpm eval calibrate` 对评测系统自身做回归校验，确保：
1. 好稿与差稿之间稳定拉开显著分差且相对排序正确；
2. 已知硬伤（新式播报腔、AI 套话、禁词泄漏、占位符等）零漏检，同时清爽样章零误报。

## 使用方法

```bash
# 运行内置 0-Token 离线 L1 校准集（CI / 调优后秒跑回归）
pnpm eval calibrate --l1-only

# 运行自定义全量 L1+L2 校准清单（可配合跨家族裁判预设）
pnpm eval calibrate --manifest ./datasets/golden/my-book-manifest.json --preset cross-family
```
