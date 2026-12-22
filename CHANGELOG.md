# Changelog

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [SemVer](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### Changed

- 许可证由「保留所有权利（All Rights Reserved）」改为 MIT 协议；移除学习用途 / 禁止竞赛类声明及对应 `NOTICE.md`，README 徽章与 `package.json` 的 `license` 字段同步更新。
- 精简中英文 README（约 11 KB → 约 4 KB）：合并重复的问题说明与流程图，保留功能、安装、使用、全部配置项与已知限制，细节指向 `docs/design.md`；中文标题统一为「Grill Me · 需求对齐闸门」。
- 进一步精简中英文 README：安装说明拆分为命令行与图形界面两种方式，并注明 `--profile` 要与当前使用的 profile 一致；完整配置、使用细节、兼容性与已知限制移至 `docs/configuration.md`。

## [0.1.4] - 2026-12-19

### Changed

- 适配 DeepSeek Harness `0.3.0-rc.4`：`engines.dsh` 改为 `^0.3.0-rc.4`。
- 「问 AI」侧栏的上下文摘要改为 `await session.readEvents()`；DSH 0.3 的 Session 不再暴露 `session.events`，旧写法拿不到对话摘要。
- 「问 AI」附图改为 `await attachments.saveImage(...)`：当前接口异步返回图片引用，旧写法会把 Promise 当作引用传给模型。
- 弹窗只读放行名单补入当前内置的只读/搜索/查看类工具：`glob`、`grep`、`cordis_inspect`、`skill`、`job_list`、`job_output`、`schedule_list`、`schedule_view`、`load_workspace_dependencies`。

### Fixed

- 「问 AI」侧栏的「停止」按钮发送的 `stop` 动词此前被 `parseAnswerLine` 白名单拒绝（未知操作），现补入白名单并加测试。

## [0.1.3] - 2026-12-05

### Changed

- 英文 README 的标题与正文改用 **Grill Me** 这个名；包名仍是 `dsh-requirement-aligner`。

## [0.1.2] - 2026-12-05

### Changed

- 英文显示名改为 **Grill Me**（`locale/en.json` 的 `meta.title`）；中文名与包名不变。

## [0.1.1] - 2026-12-04

### Fixed

- 「问 AI」侧栏有答案却不显示（真凶）：Remote 命令的真实信封是 `{ ok, value: { commandId, result } }`，而 `extractResult` 只认 `response.result`，于是宿主 1.6 秒答完、轮询也已经拿到 238 字，面板仍永远停在「正在请求模型…」。现在逐层解包 `{ok,value:{result}}` → `{ok,value:{kind}}` → `{result}` → 裸 `{kind}`；`ok:false` 直接抛出带错误码的异常，不再被当成「没有结果」。
- 「问 AI」答非所问：提示词把弹窗背景和对话摘要排在用户问题之前，模型于是去解释弹窗而不是回答问题（问「什么是流式回答」，答的却是「这是一次实测确认」）。现在用户问题排在最前，弹窗背景与对话摘要降级为「参考，不相关就忽略」，系统提示里也区分「问弹窗」和「问普通概念」两种意图。
- 侧栏状态同步失败不再静默：轮询解析不到结果或命令被拒时，面板显示「与宿主的状态同步失败（第 N 次）：原因」；连续 3 次失败停止轮询并给出刷新提示，避免无限转圈。
- 侧栏提问未送达宿主时，不再保留本地「生成中」的假气泡：`send()` 现在返回结果，`askAi` 据此收尾并显示原因。
- 侧栏失败收尾时一并停掉 200ms 的计时重绘（`setSentAt(0)`），不会再有面板关闭后仍在跑的定时器。

- 「问 AI」侧栏长时间停在“正在请求模型…”：侧栏与探针现在显式用 `reasoningEffort: 'off'`，不再先跑几十秒思考；探针 `maxTokens` 从 96 提到 256，避免推理预算吃光后 0 字符。
- 模型调用失败被静默吞掉：`llm.stream` 的失败是以终止 `finish` 分块（`kind: 'error' | 'aborted'`）返回，不是抛异常。现在统一转成异常，侧栏显示真实原因（含错误码与 HTTP 状态），探针 `error` 字段也会带上；空文本时补一句兜底提示，不再只剩一个“…”气泡。
- 侧栏在真实弹窗里仍然卡死（探针却正常）：根因是侧栏那次 `llm.stream` 没带 `sessionId` / `purpose` / `maxTokens`，与探针的请求形状不一致。补上后实测首字 456ms、1.5s 结束（`block-start → 144 × text-delta → block-end → usage → finish:stop`）。
- 首字看门狗：15 秒没有任何分块就主动中止，面板写明“模型 15 秒没有返回”，不再无限转圈；诊断记录写到系统临时目录的 `requirement-aligner-side.log`。

### Changed

- 侧栏轮询诊断改为「状态变化即记录」：首次 3 次 + 状态/累计字数变化时 + 每 40 次兜底，并带上 `delta`。此前只按计数阈值记录，清空日志后整段轮询不可见，排障时被误判成「客户端没有轮询」。
- 真实链路的行为测试已跑通并记录：弹窗三轮追问、报告 overwrite 落盘、确认后进入 Plan 模式、侧栏显示模型回答，四项验收全部通过（宿主三次作答首字 452ms / 713ms / 418ms）。

### Added

- 侧栏「停止」按钮：生成中可随时中断并保留已出现的文字（`stop` 动词）。
- 弹窗响应式与可访问性：≤720px 单列布局、侧栏改为下方堆叠；入场动效尊重 `prefers-reduced-motion`；按钮与选项补 `:focus-visible` 焦点环。
- 等待超过 8 秒时提示可以停止或直接作答。
- 侧栏端到端行为测试（`test/client.live.test.mjs`）：带真实状态存储的迷你 React 驱动「打开侧栏 → 输入 → 发送 → 轮询 → 出答案」，并覆盖同步连续失败的收尾；把 `extractResult` 换回旧实现该测试立即失败，可作为回归护栏。全部 56 例。
- 测试导入改为按自增序号隔离，避免同一毫秒内两次 `import()` 被模块缓存合并。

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
