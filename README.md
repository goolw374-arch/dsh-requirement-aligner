# Grill Me · 需求对齐闸门

**让 AI 先问清楚，再动手。** [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 插件，包名 `dsh-requirement-aligner`。

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE) [![Tests](https://github.com/goolw374-arch/dsh-requirement-aligner/actions/workflows/ci.yml/badge.svg)](https://github.com/goolw374-arch/dsh-requirement-aligner/actions/workflows/ci.yml)

中文 · [English](./README.en.md)

当需求模糊、中途改主意，或 AI 拿不准时，弹出不可跳过的对齐窗口：

- **至少 3 轮追问**：每轮 1 个关键问题 + 2–3 个选项。
- **确认前只读**：拦截写文件与执行命令。
- **可以反问**：右侧「问 AI」支持贴图，不占轮次。
- **确认才开工**：写入 `.dsh/requirements.md` 并切到 Plan 模式。

**MIT 许可：任何人可免费使用、修改和分发。** 纯本地、无遥测、无需配置。

## 安装

要求：DeepSeek Harness `^0.3.0-rc.4`、Node.js ≥ 22.19。

**命令行**（把 `desktop` 换成你正在用的 profile；`dsh web` 用 `web`）：

```bash
dsh plugin --profile desktop add github:goolw374-arch/dsh-requirement-aligner
```

**图形界面**：侧边栏「插件」→「添加插件」→ 粘贴 `https://github.com/goolw374-arch/dsh-requirement-aligner` → 安装并按提示启用，然后刷新页面。

## 使用

正常提需求即可，AI 不确定时会自动弹窗；弹窗只有 **作答 / 确认开工 / 取消** 三个出口。是否触发由模型判断，进入对齐后不能跳过。

排障：`/requirement-align-status`。更多：[配置与限制](./docs/configuration.md) · [设计说明](./docs/design.md) · [更新日志](./CHANGELOG.md) · [贡献指南](./CONTRIBUTING.md)。

## License

[MIT](./LICENSE) © 2026 goolw374-arch
