# Changelog

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [SemVer](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [0.1.0] - 2026-12-03

首个公开版本。

### Added

- `requirement_align` 工具：`ask` / `report` 两段式流程，先讲理解与盲区，再逐轮追问，最后提交结构化报告。
- 模态弹窗：贴在输入框上方，无关闭按钮、拦截 Esc、点击遮罩无效；只有作答 / 确认 / 取消三个出口。
- 强制轮次：至少完成 `minRounds`（默认 3）轮追问才允许提交报告，提前提交会被拒绝。
- 只读隔离：弹窗期间通过 `tools.guard` 放行读取/搜索/提问类工具，封锁写文件与执行命令，并返回明确错误。
- 多选支持：同一个问题可由 AI 传 `multi_select: true` 切换为多选，选项独立切换、一次提交。
- 「问 AI」侧栏：弹窗内可展开实时对画面板，由当前会话模型路由流式作答；不占用追问轮次、不解除隔离；回答承认信息不足时自动带更多上下文重答（最多两次），也可手动「带更多上下文重问」。
- 报告落盘：写入 `.dsh/requirements.md`，默认 `overwrite`，可选 `persist: "append"`；读旧文件出错时不静默覆盖。
- 自动切 Plan 模式：优先 `ctx.planMode.set`，缺失时退回内置 `/plan` 命令，失败时如实返回 `unavailable`。
- `/requirement-align-status` 命令与 `dry_run` 查探，用于排障。
- 与 `dsh-better-sidebar` 联动：确认后自动在右侧栏打开报告。
- 46 例单测（纯逻辑 + 客户端冒烟），全部不依赖浏览器。

[Unreleased]: https://github.com/goolw374-arch/dsh-requirement-aligner/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/goolw374-arch/dsh-requirement-aligner/releases/tag/v0.1.0
