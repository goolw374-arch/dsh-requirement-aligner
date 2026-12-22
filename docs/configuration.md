# 配置与使用细节

[README](../README.md) 只放快速上手；这里保留完整配置、确认后的行为、兼容性、排障与已知限制。

## 兼容性

| 项 | 要求 |
| --- | --- |
| DeepSeek Harness | `^0.3.0-rc.4`（当前适配 `0.3.0-rc.4`） |
| Node.js | ≥ 22.19 |
| 平台 | 桌面版 / Web 客户端 |
| 可选依赖 | `dsh-better-sidebar`（确认后在右侧栏打开报告） |

## 使用

正常提需求即可。遇到以下情况，AI 会调用 `requirement_align` 弹出对齐窗口：

- 需求一开始就模糊、缺关键信息；
- 执行中途需求变更，或与已完成的工作冲突；
- AI 自己不确定（工具缺失、路径不明、版本不清、行为无法确认）。

弹窗只有 **作答 / 确认开工 / 取消** 三个出口，Esc 和点击遮罩都无效。答不满 `minRounds`（默认 3）轮不能提交报告；确认前写文件、执行命令会被拒绝并明确报错。

是否触发由模型判断，插件无法读心；但一旦进入对齐流程，就无法跳过。

排障：

```text
/requirement-align-status          # 查看当前会话的对齐状态与 Plan 状态
requirement_align({dry_run: true}) # 只返回 uiReady/locked/sessionId/模型路由，不弹窗不锁定
```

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

## 确认之后

1. **写入报告**：生成 Markdown 写入 `.dsh/requirements.md`。默认 `overwrite`（只留最近一次结论，历史在「变更记录」里）；调用时传 `persist: "append"` 则追加一节。读旧文件出错会直接报错，绝不静默覆盖；插件不生成 `.bak` 副本。
2. **切到 Plan 模式**：优先 `ctx.planMode.set(agent, true)`，profile 里没有该服务时退回内置 `/plan` 命令；当前回合未结束时，会在 `agent/status = idle` 边界重试。
3. **打开报告**：装了 `dsh-better-sidebar` 的话，自动在右侧栏打开报告。

报告示例见 [requirements-example.md](./requirements-example.md)，机制与取舍见 [design.md](./design.md)。

## 已知限制

- **触发依赖模型自觉**：插件无法检测 AI 是否真的不确定；但一旦进入对齐，就无法跳过。
- **仅主会话**：子 Agent 没有面向用户的弹窗，调用会报错。
- **重启需重来**：进行中的对齐存在 Host 内存，重启后需重新发起；已落盘的报告不受影响。
- **Plan 模式依赖宿主**：没有 `planMode` 服务时退回 `/plan`；两者都不可用会如实返回 `unavailable`。
- **`append` 会让文件变长**：长期使用建议定期归档，或改用默认 `overwrite`。
