# 贡献指南

感谢你愿意花时间。这个插件是一个人踩坑踩出来的，**任何形式的贡献都算数**——包括"我这里踩到了坑"的一句话 issue。

## 报告问题

开 [issue](https://github.com/goolw374-arch/dsh-requirement-aligner/issues) 时，麻烦带上：

1. **DSH 版本**（`dsh --version` 或设置页关于页展示的版本号）
2. **平台**（Windows / macOS / Linux，Desktop 还是 Web）
3. **复现步骤**：哪个任务、哪一步触发了弹窗（或本该触发却没触发）
4. **期望 vs 实际**
5. 相关日志或截图（脱敏后再贴）

排障先跑这两个，能省一半时间：

```
/requirement-align-status
requirement_align({dry_run: true})
```

## 提交代码

```bash
git clone https://github.com/goolw374-arch/dsh-requirement-aligner.git
cd dsh-requirement-aligner
npm test        # 60 例单测，不需要浏览器
```

本地联调（以 link 方式挂到桌面版 profile，改完刷新页面即生效）：

```bash
dsh plugin --profile desktop add <本仓库绝对路径>
```

### 代码约定

- **零运行时依赖**：Host 半只用 Node 内置模块；客户端半通过 `require('react')` / `require('react-dom')` 复用宿主提供的 React，不打包自己的副本。新增依赖前请先开 issue 讨论。
- **纯逻辑放 `src/logic.js`**：参数校验、报告渲染、投影折叠、只读判定——这些都必须是可单测的纯函数，不要在 `index.js` 里写业务判断。
- **改行为就补测试**：`test/logic.test.mjs` 覆盖纯逻辑；`test/client.smoke.test.mjs` 用假 React/DOM 验证客户端模块结构与渲染内容；`test/host.integration.test.mjs` 用假 Host 服务验证完整对齐流程。
- **注释写"为什么"**：代码已经说明"做什么"，注释只补充非显然的取舍（参考 `docs/design.md` 的写法）。
- 提交信息用中文或英文都行，说清"改了什么、为什么"。

### PR 检查清单

- [ ] `npm test` 全绿
- [ ] 新增/修改的行为有对应测试
- [ ] 涉及弹窗 UI 的改动，本地刷新页面实际点过一遍
- [ ] 更新了 `CHANGELOG.md` 的 Unreleased 段
- [ ] 没有提交 `node_modules/`、`.dsh/`、本地备份文件

## 想加功能？

先开 issue 描述场景，不要直接写大 PR。合适的扩展方向（欢迎认领）：

- 更多触发信号：比如检测到"同一问题被反复追问"时建议转为对齐
- 多语言文案（目前只有 en / zh）
- 弹窗视觉与交互打磨（键盘操作、无障碍）
- 与其它插件的联动（例如把对齐报告同步进 issue / 任务系统）

## 联系

📮 3201344892@qq.com
