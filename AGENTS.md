# 小说独立评测 Harness 项目记忆与平台内容安全门禁

本项目（`information-evaluation`）是小说连载三体生产体系中的**独立第三方评测 Harness**，在写作 Harness 发布上架前执行 L1 确定性代码机审 + L2 四 Pass 独立裁判 + AB/BA 双盲对比。

## 番茄小说平台内容安全红线门禁

所有番茄平台题材评测（`tomato-scifi`、`tomato-lishi` 及默认中文连载）均须严守番茄小说官方[《内容安全须知》](https://fanqienovel.com/writer/zone/article/7231069121566212151?share_token=e806b135-14d2-403f-b88e-82afe5d4d0ef)：

- **L1 确定性机审（`src/analyzers/rules.ts`）**：
  - `external_link_or_ad`（`severe`）：拦截正文中的网址外链、微信号/QQ群、广告引流与吐槽平台话术；
  - `unsegmented_content`（`severe`）：拦截长文未分段等明显格式异常；
  - `forbidden_term_leak`（`severe`）：拦截未脱敏的现实科技公司与大模型真名；
  - `platform_safety_risk_phrase`（`medium`）：预警已踩坑的机审高频误伤歧义词句（如“插死”“暗病”、易引发低俗联想的曲线/物体比喻）并输出安全平替建议。
- **L2 独立裁判（`src/judges/prompts.ts`）与番茄题材 Rubric（`config/rubrics/tomato-*.json`）**：
  - 凡触碰涉政负面与国家安全、近代史及英烈抹黑、邪教迷信、黄赌毒、低俗色情擦边与意淫、未成年人负面导向或自杀倾向详细描写、生理不适血腥与极端暴力宣扬、错误三观或恶意挑拨性别阶级对立、侵害现实人物/企业合法权益者，一律定级 `severe` 拦截发布；
  - 对高危机审误伤措辞（如脱离语境孤立提“药”、密集堆砌“死”字、易歧义比喻）定级 `medium` 并写入 `.revise-brief.md` 优先修复。
