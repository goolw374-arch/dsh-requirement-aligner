# Grill Me · 需求对齐闸门

**让 AI 先问清楚，再动手。** 一个给 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 用的插件（包名 `dsh-requirement-aligner`）。

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![Tests](https://github.com/goolw374-arch/dsh-requirement-aligner/actions/workflows/ci.yml/badge.svg)](https://github.com/goolw374-arch/dsh-requirement-aligner/actions/workflows/ci.yml)

中文 · [English](./README.en.md)

## 做什么

当需求模糊、中途改主意，或 AI 自己拿不准时，弹出一个不可跳过的对齐窗口，先把话问清楚再开工：

- **至少 3 轮追问**：每轮 1 个关键问题，给 2–3 个具体选项。
- **确认前只读**：弹窗期间拦截写文件和执行命令，读取与搜索照常。
- **不懂就问**：右侧「问 AI」可以继续追问、贴图，不占轮次。
- **结论落盘**：确认后写入 `.dsh/requirements.md`，并自动切到 Plan 模式，先出方案再动手。

纯本地运行，不联网、不上传、无遥测；无需配置，装完即用。**MIT 许可：任何人都可以免费使用、修改和分发。**

## 安装

需要 DeepSeek Harness `^0.3.0-rc.4`（当前适配 `0.3.0-rc.4`）、Node.js ≥ 22.19，桌面版 / Web 客户端。

```bash
dsh plugin --profile desktop add github:goolw374-arch/dsh-requirement-aligner
```

装完刷新页面。也可以在 Harness 里通过插件管理器安装本目录。

## 使用

正常提需求即可。遇到以下情况，AI 会调用 `requirement_align` 弹出窗口：

- 需求一开始就模糊、缺关键信息；
- 执行中途需求变更，或与已完成的工作冲突；
- AI 自己不确定（工具缺失、路径不明、版本不清、行为无法确认）。

弹窗只有 **作答 / 确认开工 / 取消** 三个出口，Esc 和点击遮罩都无效。答不满 `minRounds`（默认 3）轮不能提交报告；确认前写文件、执行命令会被拒绝并明确报错。

> 是否触发由模型判断，插件无法读心；但一旦进入对齐流程，就无法跳过。

排障：`/requirement-align-status`，或 `requirement_align({ dry_run: true })`（只查看状态，不弹窗、不锁定）。

## 配置

插件行 `config` 均可省略：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `minRounds` | `3` | 提交报告前至少回答的轮数（最小 1） |
| `maxOptions` | `3` | 每轮最多几个选项（2–3） |
| `answerTimeoutMs` | `900000` | 弹窗等待上限（毫秒），超时解除隔离 |
| `sideAnswerTimeoutMs` | `120000` | 「问 AI」单次回答上限（毫秒） |
| `maxSideImages` | `3` | 侧栏单次提问最多附几张图 |
| `maxSideImageBytes` | `2097152` | 单张附图上限（压缩后仍超限会被丢弃） |
| `uiTtlMs` | `0` | 界面握手有效期，`0` 为不过期 |
| `requirementsFile` | `.dsh/requirements.md` | 报告相对工作区的路径 |
| `allowedTools` | 内置只读工具表 | 弹窗期间放行的工具 |
| `allowedPrefixes` | 内置只读前缀 | 按前缀放行（如 `ops_read`） |

确认后会依次：写入报告 → 切到 Plan 模式 → 若装了 `dsh-better-sidebar` 则在右侧栏打开报告。`persist: "append"` 改为追加模式；机制与取舍见 [docs/design.md](./docs/design.md)。

## 已知限制

- **触发依赖模型自觉**：插件无法检测 AI 是否真的不确定；但一旦进入对齐，就无法跳过。
- **仅主会话**：子 Agent 没有面向用户的弹窗，调用会报错。
- **重启需重来**：进行中的对齐存在 Host 内存，重启后需重新发起；已落盘的报告不受影响。
- **Plan 模式依赖宿主**：没有 `planMode` 服务时退回 `/plan`；两者都不可用会如实返回 `unavailable`。

## 开发与文档

- [设计说明](./docs/design.md) · [贡献指南](./CONTRIBUTING.md) · [更新日志](./CHANGELOG.md) · [示例报告](./docs/requirements-example.md)
- 运行测试：`npm test`（Node 内置测试，无需浏览器）
- 问题与建议：[GitHub Issues](https://github.com/goolw374-arch/dsh-requirement-aligner/issues)

## License

[MIT](./LICENSE) © 2026 goolw374-arch
