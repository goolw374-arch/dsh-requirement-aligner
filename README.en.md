# Grill Me · Requirement Alignment Gate

**Make the agent ask first — then do the work.** A plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (package name `dsh-requirement-aligner`).

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![Tests](https://github.com/goolw374-arch/dsh-requirement-aligner/actions/workflows/ci.yml/badge.svg)](https://github.com/goolw374-arch/dsh-requirement-aligner/actions/workflows/ci.yml)

[中文](./README.md) · English

## What it does

When the request is vague, changes mid-task, or the model is unsure, it opens a blocking alignment dialog — and gets the details settled before any work starts:

- **At least 3 rounds of questions** — one focused question per round, with 2–3 concrete options.
- **Read-only until you confirm** — file writes and shell commands are blocked while the dialog is open; reading and searching still work.
- **Ask as you go** — the "Ask AI" panel on the right supports follow-ups and images without using a round.
- **Decisions are saved** — on confirm, a report is written to `.dsh/requirements.md` and the session switches to Plan mode.

Runs locally: no network, no uploads, no telemetry; nothing to configure. **MIT licensed — anyone can use, modify and share it for free.**

## Install

Requires DeepSeek Harness `^0.3.0-rc.4` (adapted to `0.3.0-rc.4`), Node.js ≥ 22.19, on the desktop / web client.

```bash
dsh plugin --profile desktop add github:goolw374-arch/dsh-requirement-aligner
```

Refresh the page afterward. You can also install this directory through the plugin manager inside Harness.

## Usage

Just describe your task. The agent calls `requirement_align` and opens the dialog when:

- the request is vague or missing key information;
- requirements change mid-task, or conflict with work already done;
- the agent is unsure (missing tool, unclear path, unknown version, unverifiable behavior).

The only exits are **answer / confirm / cancel** — Escape and backdrop clicks do nothing. A report cannot be submitted before `minRounds` (default 3) answers, and file writes or shell commands are rejected with an explicit error until you confirm.

> Triggering depends on the model's judgment; the plugin cannot read minds. Once alignment starts, it cannot be skipped.

Troubleshooting: `/requirement-align-status`, or `requirement_align({ dry_run: true })` (status only; no dialog, no lock).

## Configuration

All keys under the plugin row's `config` are optional:

| Key | Default | Meaning |
| --- | --- | --- |
| `minRounds` | `3` | Rounds required before a report can be submitted (min 1) |
| `maxOptions` | `3` | Max options per question (2–3) |
| `answerTimeoutMs` | `900000` | How long the dialog waits before closing and releasing the lock |
| `sideAnswerTimeoutMs` | `120000` | Timeout for a single "Ask AI" answer |
| `maxSideImages` | `3` | Max images per side-panel question |
| `maxSideImageBytes` | `2097152` | Per-image size cap (still too large after compression → dropped) |
| `uiTtlMs` | `0` | UI handshake TTL; `0` means it never expires |
| `requirementsFile` | `.dsh/requirements.md` | Report path relative to the workspace |
| `allowedTools` | built-in read-only list | Tools allowed while the dialog is open |
| `allowedPrefixes` | built-in read-only prefixes | Prefix-based allow rules (e.g. `ops_read`) |

After you confirm, it writes the report → switches the session to Plan mode → opens the report in the sidebar if `dsh-better-sidebar` is installed. Pass `persist: "append"` to append instead of overwrite; see [docs/design.md](./docs/design.md) for the reasoning.

## Known limitations

- **Triggering depends on the model.** The plugin cannot detect whether the model is truly unsure; once alignment starts, however, it cannot be skipped.
- **Main session only.** Sub-agents have no user-facing dialog; calling from one errors out.
- **Restarts reset alignment.** An in-flight alignment lives in Host memory and must be restarted; saved reports are unaffected.
- **Plan mode depends on the host.** Without the `planMode` service it falls back to `/plan`; if both fail it returns `unavailable` honestly.

## Development & docs

- [Design notes](./docs/design.md) · [Contributing](./CONTRIBUTING.md) · [Changelog](./CHANGELOG.md) · [Example report](./docs/requirements-example.md)
- Run tests: `npm test` (Node's built-in test runner, no browser needed)
- Issues and ideas: [GitHub Issues](https://github.com/goolw374-arch/dsh-requirement-aligner/issues)

## License

[MIT](./LICENSE) © 2026 goolw374-arch
