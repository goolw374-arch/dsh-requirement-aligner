# Grill Me · Requirement Alignment Gate

**Make the agent ask first — then do the work.** A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) plugin (package `dsh-requirement-aligner`).

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE) [![Tests](https://github.com/goolw374-arch/dsh-requirement-aligner/actions/workflows/ci.yml/badge.svg)](https://github.com/goolw374-arch/dsh-requirement-aligner/actions/workflows/ci.yml)

[中文](./README.md) · English

When the request is vague, changes mid-task, or the model is unsure, a blocking dialog settles the details before any work starts:

- **At least 3 rounds** — one focused question each, with 2–3 concrete options.
- **Read-only until you confirm** — file writes and shell commands are blocked.
- **Ask as you go** — the "Ask AI" panel supports images without using a round.
- **Confirm, then work** — a report is saved to `.dsh/requirements.md` and the session switches to Plan mode.

**MIT licensed — anyone can use, modify and share it for free.** Local, no telemetry, no configuration.

## Install

Requires DeepSeek Harness `^0.3.0-rc.4`, Node.js ≥ 22.19.

**CLI** (replace `desktop` with your profile; use `web` for `dsh web`):

```bash
dsh plugin --profile desktop add github:goolw374-arch/dsh-requirement-aligner
```

**GUI** — Plugins → Add plugin → paste `https://github.com/goolw374-arch/dsh-requirement-aligner` → install and enable when prompted, then refresh the page.

## Usage

Just describe your task; the dialog appears when the model is unsure. The only exits are **answer / confirm / cancel**. Triggering is up to the model; once alignment starts, it cannot be skipped.

Troubleshooting: `/requirement-align-status`. More: [Configuration & limits](./docs/configuration.md) (Chinese) · [Design notes](./docs/design.md) (Chinese) · [Changelog](./CHANGELOG.md) · [Contributing](./CONTRIBUTING.md).

## License

[MIT](./LICENSE) © 2026 goolw374-arch
