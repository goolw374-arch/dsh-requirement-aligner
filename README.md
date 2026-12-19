<!-- study-only-notice -->
> [!IMPORTANT]
> **学习用途声明 / Study-Only Notice**
>
> 本仓库仅用于个人学习与记录，内容均为个人学习笔记，不构成正式文档或教学材料。如需使用、引用或转载，请先通过邮箱 **3201344892@qq.com** 联系我取得授权；**禁止将本仓库内容用于任何比赛、竞赛或类似活动**。详见 [NOTICE.md](NOTICE.md) 与 [LICENSE](LICENSE)。
>
> This repository is for personal study and note-taking only. All content is personal study notes, not official documentation or teaching material. Please contact **3201344892@qq.com** before using, quoting, or reposting any content. **Use in any competition, contest, or similar event is strictly prohibited.** See [NOTICE.md](NOTICE.md) and [LICENSE](LICENSE).

---

# dsh-requirement-aligner · 需求对齐闸门

**当 AI 不确定、需求模糊、或你中途改主意时，用一个贴着输入框、不可跳过的弹窗，先把它和你"对齐"清楚，再动手。**

适用于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 桌面版（web 客户端）。

[![License: All Rights Reserved](https://img.shields.io/badge/License-All%20Rights%20Reserved-red.svg)](./LICENSE)
[![Tests](https://github.com/goolw374-arch/dsh-requirement-aligner/actions/workflows/ci.yml/badge.svg)](https://github.com/goolw374-arch/dsh-requirement-aligner/actions/workflows/ci.yml)

中文 · [English](./README.en.md)

---

## 摘要

用 AI 干活，最贵的成本不是写不出来，而是**写错方向**——需求没想清楚就开干、说到一半又改主意、它自己没把握也不问。

`dsh-requirement-aligner` 给 DeepSeek Harness 加了一道不可跳过的闸门：**需求模糊、中途变更、或 AI 不确定时，先弹窗把话问清楚，再动手。**

- 弹窗期间**全局只读**——写文件、执行命令全部拦下，避免"还没对齐就先改了一半"；
- **结构化追问至少 3 轮**，每轮只问一个关键问题、给 2–3 个具体选项，不问"你确定吗"这种废话；
- 看不懂可以直接在右侧「问 AI」侧栏追问（可贴图，不占轮次）；
- 对齐完落盘一份**《需求对齐报告》**到 `.dsh/requirements.md`，你确认后才开工，并自动切到 Plan 模式。

不联网、不上传、无遥测，纯本地插件。装完即用，不需要额外配置。

---

## 它解决什么问题

用 AI 干活，真正浪费时间的往往不是"写不出来"，而是**写错方向**：

| 痛点 | 现场长什么样 | 代价 |
| --- | --- | --- |
| **需求模糊就开干** | "帮我优化一下这个页面" → AI 挑了最省事的一种理解，做了两小时 | 返工，还要拆掉已经改过的文件 |
| **中途改需求** | 你说"算了还是用 A 方案" → AI 顺着旧假设继续写 | 产出对不上，前后矛盾 |
| **AI 自己没把握也不问** | 工具名、路径、版本都不确定，硬猜一个继续跑 | 报错、跑偏、脏数据 |
| **问了等于没问** | 顶多弹一句"你确定吗？" → 点一下确认框就没了，AI 照样按自己的想法做 | 心理上的确认，不是事实上的对齐 |

现有做法的共同缺陷：**没有结构化追问，没有强制轮次数，没有副作用隔离**。你还没想清楚，AI 已经开始改文件了。

## 它怎么解决

```
发现问题（模糊 / 变更 / 冲突 / AI 不确定）
        │
        ▼
   requirement_align 工具
        │
        ├─ ① 弹窗打开 · 全局只读隔离（写文件、执行命令全部拦截）
        ├─ ② AI 先讲清"我怎么理解这件事"和"我哪里不清楚"
        ├─ ③ 逐轮追问（默认 ≥3 轮），每轮 1 个关键问题 + 2–3 个具体选项（可多选）
        ├─ ④ 看不懂？弹窗右侧「问 AI」侧栏：可贴图提问，点发送后立刻有「正在请求模型」动效，回答流式回显在弹窗内（不占轮次）
        └─ ⑤ 生成《需求对齐报告》→ 你确认开工 / 继续补充 / 取消
                 │
                 ▼
        报告落盘 .dsh/requirements.md ＋ 自动切 Plan 模式
```

四个硬约束，缺一个这套机制就会退化成"弹个确认框"：

1. **不可跳过**：模态弹窗没有关闭按钮，Esc 被拦截，点遮罩无效。只有作答、确认、取消三个出口。
2. **确认前不许动**：Host 侧对该 Agent 安装 `tools.guard`，只放行读取/搜索/提问类工具；写文件、执行命令一律拦截并明确报错，不是静默失败。
3. **必须追问够轮次**：少于 `minRounds`（默认 3）轮就想提交报告？直接拒绝。
4. **结论要留痕**：报告写进工作区 `.dsh/requirements.md`，之后的执行有据可查；同时切到 Harness 原生 Plan 模式，先出方案再动手。

> 一句话：**把"你确定吗"变成"先对齐、再开工"的流程**，而不是一次点击。

## 快速开始

### 安装

从 GitHub 直装（推荐）：

```bash
dsh plugin --profile desktop add github:goolw374-arch/dsh-requirement-aligner
```

或在 Harness 里用插件管理器安装本目录：

```
plugin_manager action: install_bundle target: "<本目录绝对路径>"
```

安装后**刷新页面**（客户端模块随页面加载），弹窗才会出现。

依赖：DeepSeek Harness `^0.3.0-rc.4`（适配 `0.3.0-rc.4`）、Node.js ≥ 22.19。

### 使用

不用记任何命令。装好之后正常提需求即可，AI 在下面这些时刻会主动弹窗：

- 任务一开始就模糊、缺关键信息；
- 执行中途出现新需求、需求变更、或与已完成工作冲突；
- AI 自己"不确定该怎么做"（工具缺失、路径不明、版本不清、行为无法确认）。

判断由模型做（插件读不了心），但策略段和工具描述把边界写死了：**"不确定"不是"任务大"，而是"我到底确不确定"**。简单明确的任务直接放行，不弹窗。

### 排障

```
/requirement-align-status          # 查看当前会话的对齐状态与 Plan 状态
requirement_align({dry_run: true}) # 只返回 uiReady/locked/sessionId/模型路由，不弹窗不锁定
```

## 配置

插件行 `config` 均为可选：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `minRounds` | `3` | 提交报告前必须完成的追问轮数，最小 1 |
| `maxOptions` | `3` | 每轮最多展示的选项数，2–3 |
| `answerTimeoutMs` | `900000` | 弹窗等待上限（毫秒），超时关闭并解除隔离 |
| `sideAnswerTimeoutMs` | `120000` | 「问 AI」侧栏单次回答上限，超时中断流式回答 |
| `maxSideImages` | `3` | 侧栏单次提问最多附几张图 |
| `maxSideImageBytes` | `2097152` | 单张附图上限（压缩后仍超限会被丢弃） |
| `uiTtlMs` | `0` | 界面握手有效期；`0` 表示不过期 |
| `requirementsFile` | `.dsh/requirements.md` | 报告相对工作区的路径 |
| `allowedTools` | 读取类工具表 | 覆盖弹窗期间的放行名单 |
| `allowedPrefixes` | 读取类前缀 | 按前缀放行（如 `ops_read`） |

## 产物与联动

确认开工后依次发生三件事：

1. **写报告** —— 生成 Markdown 写入 `.dsh/requirements.md`。默认 `overwrite`（只留最近一次结论，历史在「变更记录」里）；调用时传 `persist: "append"` 则追加一节。读旧文件出错会直接报错，绝不静默覆盖；插件不生成 `.bak` 副本。
2. **切 Plan 模式** —— 优先 `ctx.planMode.set(agent, true)`，profile 里没有该服务时退回内置 `/plan` 命令；若当前回合未结束，在 `agent/status = idle` 边界自动重试，避免卡在"意图已排队"。
3. **开报告** —— 装了 `dsh-better-sidebar` 的话，自动在右侧栏打开报告文件。

示例报告见 [`docs/requirements-example.md`](./docs/requirements-example.md)，机制细节见 [`docs/design.md`](./docs/design.md)。

## 兼容性

| 项 | 要求 |
| --- | --- |
| DeepSeek Harness | `^0.3.0-rc.4`（适配 `0.3.0-rc.4`） |
| Node.js | ≥ 22.19 |
| 平台 | Desktop / Web 客户端（`dsh.client.platform = web`） |
| 可选依赖 | `dsh-better-sidebar`（右侧栏自动打开报告） |

## 仓库结构

```
dsh-requirement-aligner/
├─ src/
│  ├─ index.js            # Host 半：工具、命令、投影折叠、只读守卫、报告落盘
│  ├─ logic.js            # 纯函数：参数校验、报告渲染、投影折叠、只读判定
│  └─ client.js           # Web 客户端半：贴输入框的 Modal +「问 AI」侧栏
├─ locale/               # en / zh 文案
├─ test/                 # node:test 单测（60 例，无浏览器/真实 DOM 依赖）
├─ docs/
│  ├─ design.md           # 设计说明：为什么这么实现、关键取舍
│  └─ requirements-example.md
├─ cordis.patch.yml       # 插件挂载声明
├─ icon.svg
├─ index.js               # 兼容入口：转发到 src/index.js（旧安装仍能解析）
├─ package.json
└─ README.md / README.en.md
```

## 开发与测试

```bash
git clone https://github.com/goolw374-arch/dsh-requirement-aligner.git
cd dsh-requirement-aligner
npm test          # 60 例：逻辑 / 客户端冒烟 / 侧栏轮询 / Host 集成
```

`logic.test.mjs` 覆盖校验、报告渲染、投影折叠、只读判定；`client.smoke.test.mjs` 用假的模块加载器 / React / DOM 载入 `client.js`，验证模块注册、挂载点、界面握手、提问与报告弹窗的渲染内容；`client.live.test.mjs` 驱动侧栏轮询链路；`host.integration.test.mjs` 用假的 Host 服务走通「握手 → 三轮追问 → 确认 → 写报告 → Plan 兜底」并覆盖 `session.readEvents()` 与异步 `saveImage`——**都不需要浏览器**。

改动后本地验证：

```bash
dsh plugin --profile desktop add <本目录绝对路径>   # 以 link 方式挂载，改完刷新页面即生效
```

## 已知限制

- **触发依赖模型自觉**：插件无法检测"AI 内心不确定"。策略段 + 工具描述是现有 API 下能做到的最强约束。
- **侧栏关闭思考**：弹窗内的「问 AI」用 `reasoningEffort: 'off'` 调模型，先要秒回再看质量；要更深的解释可以在弹窗里连续追问，或直接作答。
- **Plan 模式兜底**：取不到 `planMode` 服务时自动执行内置 `/plan`；两者都失败会如实返回 `planMode:"unavailable"`。
- **界面没就绪不会锁**：客户端挂载时先发一次握手，没握手就拒绝进入只读隔离并提示刷新——避免"锁死但没有弹窗"。
- **仅主会话**：子 Agent 没有面向用户的弹窗，调用会直接报错。
- **跨进程不持久**：进行中的对齐存在 Host 内存，重启后需重新发起（已落盘的报告不受影响）。
- **`append` 会让文件变长**：长期使用建议定期归档，或改用默认 `overwrite`。

## 联系与共建

- 作者：**goolw374-arch** · 📮 [3201344892@qq.com](mailto:3201344892@qq.com)
- 问题反馈：[GitHub Issues](https://github.com/goolw374-arch/dsh-requirement-aligner/issues)
- 想认领任务：[#5 共建清单](https://github.com/goolw374-arch/dsh-requirement-aligner/issues/5)（含四个可直接上手的任务）
- 贡献指南：[CONTRIBUTING.md](./CONTRIBUTING.md)

这个插件是一个人踩坑踩出来的，很多边界情况还没覆盖到——比如别的工具名、别的 DSH profile、别的模型路由。**如果你也在用 DSH，欢迎一起维护**：提 issue 说清场景和期望，或者直接开 PR 改代码、补测试、修文档，都算贡献。看到会回。

## License

[保留所有权利](./LICENSE) © 2026 goolw374-arch · 详见 [NOTICE.md](./NOTICE.md)

---

## English

An English README is available: [README.en.md](./README.en.md).
