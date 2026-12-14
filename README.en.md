<!-- study-only-notice -->
> [!IMPORTANT]
> **学习用途声明 / Study-Only Notice**
>
> 本仓库仅用于个人学习与记录，内容均为个人学习笔记，不构成正式文档或教学材料。如需使用、引用或转载，请先通过邮箱 **3201344892@qq.com** 联系我取得授权；**禁止将本仓库内容用于任何比赛、竞赛或类似活动**。详见 [NOTICE.md](NOTICE.md) 与 [LICENSE](LICENSE)。
>
> This repository is for personal study and note-taking only. All content is personal study notes, not official documentation or teaching material. Please contact **3201344892@qq.com** before using, quoting, or reposting any content. **Use in any competition, contest, or similar event is strictly prohibited.** See [NOTICE.md](NOTICE.md) and [LICENSE](LICENSE).

---

# Grill Me · Requirement Alignment Gate

**When the model is unsure, the request is vague, or you change your mind mid-task, a blocking modal attached to the composer makes it align with you — before it writes any code.**

For [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (desktop / web client).

[![License: All Rights Reserved](https://img.shields.io/badge/License-All%20Rights%20Reserved-red.svg)](./LICENSE)
[![Tests](https://github.com/goolw374-arch/dsh-requirement-aligner/actions/workflows/ci.yml/badge.svg)](https://github.com/goolw374-arch/dsh-requirement-aligner/actions/workflows/ci.yml)

[中文](./README.md) · English

---

## Summary

The expensive part of working with an agent is not "it can't write the code" — it is **writing the wrong thing**: starting before the request is clear, changing your mind halfway, or the model guessing when it is not sure.

**Grill Me** (package name `dsh-requirement-aligner`) adds a gate you cannot skip to DeepSeek Harness: **when the request is vague, changes mid-task, or the model is unsure, it clarifies in a modal first, then starts.**

- **Read-only while the modal is open** — file writes and shell commands are blocked, so nothing is half-edited before alignment;
- **At least three structured rounds** — one focused question per round with 2–3 concrete options, not "are you sure?";
- Lost? Ask the model in the side panel (images allowed) without consuming a round;
- On confirm, a written **alignment report** lands in `.dsh/requirements.md` and the session switches to Plan mode.

No network, no uploads, no telemetry — a purely local plugin. Install and use; no extra configuration.

## The problem

When you delegate work to an agent, the expensive failures are rarely "it couldn't write the code" — they are **it wrote the wrong thing**:

| Pain | What it looks like | Cost |
| --- | --- | --- |
| **Vague request, immediate action** | "Tidy up this page a bit" → the model picks the cheapest interpretation and works for two hours | Rework, plus unwinding files it already touched |
| **Requirements change mid-flight** | "Actually, let's go with plan A" → it keeps building on the old assumption | Output no longer matches; contradictions pile up |
| **The model is unsure but doesn't ask** | Tool name, path, or version unknown — it guesses and keeps going | Errors, dead ends, dirty state |
| **Asking without teeth** | At best it pops "are you sure?" → you click OK, it proceeds exactly as before | The feeling of confirmation, not actual alignment |

What existing approaches share: **no structured questioning, no minimum rounds, no side-effect isolation.** By the time you've thought it through, the model is already editing files.

## How it works

```
Problem detected (vague / changed / conflicting / model unsure)
        │
        ▼
   requirement_align tool
        │
        ├─ ① Modal opens · global read-only isolation (writes & shell blocked)
        ├─ ② Model states what it understands and what is missing
        ├─ ③ Rounds of focused questions (≥3 by default), one question each, 2–3 concrete options (multi-select supported)
        ├─ ④ Lost? Ask the model from the built-in side panel (images supported); the modal returns when the answer is done (no round consumed)
        └─ ⑤ An alignment report is generated → confirm / keep clarifying / cancel
                 │
                 ▼
        Report saved to .dsh/requirements.md ＋ session switches to Plan mode
```

Four hard constraints — remove any one and this degrades back into "a confirmation popup":

1. **Cannot be skipped.** The modal has no close button, Escape is intercepted, clicking the backdrop does nothing. Only three exits: answer, confirm, cancel.
2. **Nothing moves before confirmation.** A `tools.guard` is installed on the current agent: read/search/ask tools pass, file writes and shell commands are rejected with an explicit error — not a silent failure.
3. **Enough rounds are required.** Trying to submit the report before `minRounds` (default 3) is refused outright.
4. **The conclusion is recorded.** The report is written to `.dsh/requirements.md`, and the session switches to Harness's native Plan mode so a plan comes before the work.

> In one line: **turn "are you sure?" into "align first, then start."**

## Quick start

### Install

From GitHub:

```bash
dsh plugin --profile desktop add github:goolw374-arch/dsh-requirement-aligner
```

Or install the local directory through the plugin manager:

```
plugin_manager action: install_bundle target: "<absolute path to this repo>"
```

**Refresh the page** afterward — the client module loads with the page.

Requirements: DeepSeek Harness `0.2.1-rc.3` or newer (verified on `0.2.2-rc.5`), Node.js ≥ 22.19.

### Usage

No commands to memorize. Just describe your task; the modal appears when:

- the request is vague or missing key information from the start;
- requirements are added or changed mid-task, or conflict with work already done;
- the model itself is unsure (missing tool, unclear path, unknown version, unverifiable behavior).

The judgment is made by the model (the plugin cannot read minds), but the policy prompt and the tool description draw the line: **"unsure" means "I genuinely don't know", not "this task is big"**. Clear, simple tasks pass through without a modal.

### Troubleshooting

```
/requirement-align-status          # alignment state and Plan state for this session
requirement_align({dry_run: true}) # returns uiReady/locked/sessionId/model route; no modal, no lock
```

## Configuration

All keys are optional, on the plugin row's `config`:

| Key | Default | Meaning |
| --- | --- | --- |
| `minRounds` | `3` | Rounds required before a report can be submitted (min 1) |
| `maxOptions` | `3` | Max options per question (2–3) |
| `answerTimeoutMs` | `900000` | How long the modal waits before closing and releasing the lock |
| `sideAnswerTimeoutMs` | `120000` | Timeout for a single side-panel answer |
| `maxSideImages` | `3` | Max images attached to one side-panel question |
| `maxSideImageBytes` | `2097152` | Per-image size cap (still too large after compression → dropped) |
| `uiTtlMs` | `0` | UI handshake TTL; `0` means it never expires |
| `requirementsFile` | `.dsh/requirements.md` | Report path relative to the workspace |
| `allowedTools` | built-in read-only list | Overrides the allowed tools while the modal is open |
| `allowedPrefixes` | built-in read-only prefixes | Prefix-based allow rules (e.g. `ops_read`) |

## What it produces

After you confirm:

1. **The report is written** to `.dsh/requirements.md`. Default is `overwrite` (the latest alignment only; history stays in the "Changes" section); pass `persist: "append"` to append a section instead. A failure reading the old file is an error, never a silent overwrite. No `.bak` copies are created on purpose.
2. **The session switches to Plan mode** — via `ctx.planMode.set(agent, true)` when the service exists, falling back to the built-in `/plan` command; if the turn is still running, it retries at the `agent/status = idle` boundary.
3. **The report opens in the sidebar** if `dsh-better-sidebar` is installed.

Sample report: [`docs/requirements-example.md`](./docs/requirements-example.md). Design notes: [`docs/design.md`](./docs/design.md).

## Compatibility

| Item | Requirement |
| --- | --- |
| DeepSeek Harness | `^0.2.1-rc.3` (verified on `0.2.2-rc.5`) |
| Node.js | ≥ 22.19 |
| Surface | Desktop / web client (`dsh.client.platform = web`) |
| Optional | `dsh-better-sidebar` (auto-open the report) |

## Repository layout

```
dsh-requirement-aligner/
├─ src/
│  ├─ index.js            # Host: tool, commands, projection fold, read-only guard, report writing
│  ├─ logic.js            # Pure functions: validation, report rendering, projection fold, read-only rules
│  └─ client.js           # Web client: modal above the composer + "ask the model" side panel
├─ locale/                # en / zh
├─ test/                  # node:test suite (46 cases, no browser needed)
├─ docs/
│  ├─ design.md            # Why it is built this way; trade-offs
│  └─ requirements-example.md
├─ cordis.patch.yml        # bundle mount declaration
├─ icon.svg
├─ index.js                # compatibility entry: re-exports src/index.js
├─ package.json
└─ README.md / README.en.md
```
## Development

```bash
git clone https://github.com/goolw374-arch/dsh-requirement-aligner.git
cd dsh-requirement-aligner
npm test          # = node --test test/logic.test.mjs test/client.smoke.test.mjs
```

`logic.test.mjs` covers validation, report rendering, projection folding and read-only decisions. `client.smoke.test.mjs` loads `client.js` with a fake module loader / React / DOM to verify module registration, mount point, UI handshake, and the rendered content of both the question and the report modal — **no browser required**.

Local iteration (link the checkout into your profile, then refresh the page):

```bash
dsh plugin --profile desktop add <absolute path to this repo>
```

## Known limitations

- **Triggering depends on the model.** The plugin cannot detect uncertainty. The policy prompt plus the tool description is the strongest constraint the current API allows.
- **The side panel thinks less.** "Ask AI" calls the model with `reasoningEffort: 'off'` so answers start fast; ask again in the panel when an explanation needs more depth.
- **Plan mode fallback.** Without the `planMode` service it runs `/plan`; if both fail it returns `planMode: "unavailable"` instead of pretending.
- **No lock without a UI.** The client half handshakes on mount; without a handshake the tool refuses to lock and tells you to refresh — better than being locked with no modal.
- **Main session only.** Sub-agents have no user-facing modal; calling from one errors out.
- **Not persisted across processes.** In-flight alignment lives in Host memory; a restart means starting over (saved reports are unaffected).
- **`append` grows the file.** Archive periodically, or keep the default `overwrite`.

## Contributing

- Issues: [GitHub Issues](https://github.com/goolw374-arch/dsh-requirement-aligner/issues)
- Want a task? See the pinned [#5 contributor roadmap](https://github.com/goolw374-arch/dsh-requirement-aligner/issues/5).
- Guide: [CONTRIBUTING.md](./CONTRIBUTING.md)

This plugin was built by one person hitting one problem at a time, so plenty of edges are still uncovered — other tool names, other DSH profiles, other model routes. **If you use DSH too, contributions are welcome**: an issue with the scenario and your expectation counts, and so does a PR with code, tests, or docs.

Contact: **goolw374-arch** · 📮 [3201344892@qq.com](mailto:3201344892@qq.com)

## License

[All Rights Reserved](./LICENSE) © 2026 goolw374-arch · See [NOTICE.md](./NOTICE.md)
