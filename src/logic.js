/**
 * Pure, framework-free logic for `dsh-requirement-aligner`.
 *
 * Everything in this module is a plain function so it can be covered by
 * `node --test` without booting a Harness. The Host plugin (`index.js`) owns
 * side effects; the session projection and validation rules live here.
 *
 * @module dsh-requirement-aligner/logic
 */

import path from 'node:path'

/** Model-facing tool that opens the alignment modal. */
export const TOOL_NAME = 'requirement_align'

/** Human command the modal uses to hand an answer back to the Host. */
export const ANSWER_COMMAND = 'requirement-align-answer'

/**
 * Client → Host handshake command: the modal half calls it once after it
 * mounts, proving a rendered UI exists for this session. The tool refuses to
 * lock the session without a recent handshake, so a stale page can never
 * strand the agent behind a modal that is not on screen.
 */
export const READY_COMMAND = 'requirement-align-ready'

/**
 * Diagnostic command: reports the live alignment and plan-mode state for the
 * current session. Used by the shrinkwrap self-check, harmless otherwise.
 */
export const STATUS_COMMAND = 'requirement-align-status'

/**
 * Polling command used by the modal's side chat: returns the live streamed
 * messages so the client can render an answer token by token. Host-side
 * streaming writes are not session events, so a projection cannot carry them.
 */
export const SIDE_STATE_COMMAND = 'requirement-align-side-state'

/** Session projection key carrying the live modal state. */
export const PROJECTION_KEY = 'requirement-align'

/** Prefix a successful confirm writes into the command result text. */
export const SAVED_PREFIX = 'REQALIGN_SAVED:'

/**
 * Minimal schema stand-in: the projection registry only calls `.parse()`.
 * @type {{ parse: (value: unknown) => unknown }}
 */
export const PASSTHROUGH_SCHEMA = Object.freeze({ parse: (value) => value })

/** Default number of mandatory Socratic rounds. */
export const MIN_ROUNDS = 3

/** Default maximum number of options per round. */
export const MAX_OPTIONS = 3

/** Default relative path of the persisted report. */
export const DEFAULT_REQUIREMENTS_FILE = '.dsh/requirements.md'

/** Most images one side-panel answer may carry. */
export const MAX_IMAGES = 3

/** Largest single image accepted after the browser downscales it. */
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024

/** Media types the attachment service accepts for images. */
export const IMAGE_MEDIA_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp'])

/** A valid data URL carrying one of {@link IMAGE_MEDIA_TYPES} as base64. */
const IMAGE_DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/

/**
 * Take only the images the Host can actually store.
 *
 * The browser decides what to paste, so this is the boundary that protects the
 * attachment service: wrong shapes and oversized payloads are dropped instead
 * of failing the whole answer.
 *
 * @param {unknown} raw The `images` field of an answer payload.
 * @param {{max?: number, maxBytes?: number}} [limits]
 * @returns {{images: Array<{mediaType: string, name: string, dataUrl: string}>, rejected: Array<{index: number, reason: string}>}}
 */
export function normalizeImages(raw, limits = {}) {
  const max = Number.isFinite(limits.max) && limits.max >= 0 ? Math.floor(limits.max) : MAX_IMAGES
  const maxBytes = Number.isFinite(limits.maxBytes) && limits.maxBytes > 0 ? limits.maxBytes : MAX_IMAGE_BYTES
  const images = []
  const rejected = []
  if (!Array.isArray(raw)) return { images, rejected }
  for (let index = 0; index < raw.length; index += 1) {
    if (images.length >= max) {
      rejected.push({ index, reason: `最多只接收 ${max} 张图片。` })
      continue
    }
    const item = raw[index]
    if (item === null || typeof item !== 'object') {
      rejected.push({ index, reason: '图片项必须是对象。' })
      continue
    }
    const dataUrl = str(item.dataUrl)
    const match = IMAGE_DATA_URL.exec(dataUrl)
    if (match === null) {
      rejected.push({ index, reason: '图片必须是受支持的 base64 data URL。' })
      continue
    }
    const base64 = match[2]
    if (Math.floor((base64.length * 3) / 4) > maxBytes) {
      rejected.push({ index, reason: `单张图片不能超过 ${Math.round(maxBytes / 1024 / 1024)}MB。` })
      continue
    }
    images.push({ mediaType: match[1], name: str(item.name).slice(0, 120), dataUrl })
  }
  return { images, rejected }
}

/**
 * Split one accepted data URL into the bytes' media type and base64 payload.
 *
 * @param {string} dataUrl Value already accepted by {@link normalizeImages}.
 * @returns {{mediaType: string, base64: string, bytes: Uint8Array} | null}
 */
export function decodeDataUrl(dataUrl) {
  const match = IMAGE_DATA_URL.exec(typeof dataUrl === 'string' ? dataUrl.trim() : '')
  if (match === null) return null
  return { mediaType: match[1], base64: match[2], bytes: new Uint8Array(Buffer.from(match[2], 'base64')) }
}

/**
 * Tools that stay usable while the alignment modal is open. Names mirror the
 * tools this deployment actually exposes (`dsh-ops` file readers, MCP readers,
 * the built-in ask/plan tools) — not the abstract `read`/`bash` pair.
 */
export const DEFAULT_READ_ONLY_TOOLS = Object.freeze([
  'requirement_align',
  'ask_user_question',
  'list_agents',
  'wait_agent',
  'web_search',
  'web_fetch',
  'read_image',
  'glob',
  'grep',
  'cordis_inspect',
  'skill',
  'job_list',
  'job_output',
  'schedule_list',
  'schedule_view',
  'load_workspace_dependencies',
  'ops_inspect_local_file',
  'ops_read_files',
  'ops_read_table',
  'ops_read_docx',
  'ops_read_pdf',
  'ops_grep',
  'ops_glob',
  'ops_stat',
  'ops_diff',
  'ops_result',
  'ops_discover_tools',
  'acp_status',
  'search_context',
])

/** Extra allow rules by name prefix (readers added later still work). */
export const DEFAULT_READ_ONLY_PREFIXES = Object.freeze([
  'read',
  'search',
  'list_',
  'get_',
  'ops_inspect',
  'ops_read',
  'ops_grep',
  'ops_glob',
  'ops_stat',
  'ops_diff',
])

/**
 * Fresh projection state.
 * @returns {{pending: null, confirmed: null, answered: number, commandIds: string[]}}
 */
export function initialState() {
  return { pending: null, confirmed: null, answered: 0, commandIds: [] }
}

/** @param {unknown} value @returns {string} */
function str(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/** @param {unknown} value @returns {string[]} */
function strList(value) {
  return Array.isArray(value) ? value.map(str).filter((item) => item !== '') : []
}

/** @param {string} error @returns {{ok: false, error: string}} */
function err(error) {
  return { ok: false, error }
}

/**
 * Normalize the option list of one Socratic round.
 * @param {unknown} raw Option array from the model.
 * @param {number} [max] Maximum accepted options.
 * @returns {{label: string, description: string}[]}
 */
export function normalizeOptions(raw, max = MAX_OPTIONS) {
  if (!Array.isArray(raw)) return []
  const options = []
  for (const item of raw) {
    if (options.length >= max) break
    if (item === null || typeof item !== 'object') continue
    const label = str(item.label)
    if (label === '') continue
    options.push({ label, description: str(item.description) })
  }
  return options
}

/**
 * Validate an `action: 'ask'` call.
 * @param {Record<string, unknown>} args Model arguments.
 * @param {{minRounds?: number, maxOptions?: number}} [cfg]
 * @returns {{ok: true, value: object} | {ok: false, error: string}}
 */
export function validateAsk(args, cfg = {}) {
  const understanding = str(args?.understanding)
  if (understanding === '') return err('understanding 不能为空：先写清你对当前情况的理解。')
  const blindSpots = strList(args?.blind_spots)
  if (blindSpots.length === 0) return err('blind_spots 至少 1 条：明确列出你不清楚、需要用户拍板的点。')
  const question = str(args?.question)
  if (question === '') return err('question 不能为空：每轮只问 1 个关键问题。')
  const options = normalizeOptions(args?.options, cfg.maxOptions ?? MAX_OPTIONS)
  if (options.length < 2) return err('options 至少 2 个：给出具体的候选项供用户点选。')
  return {
    ok: true,
    value: {
      understanding,
      blindSpots,
      question,
      options,
      allowCustom: args?.allow_custom !== false,
      multiSelect: args?.multi_select === true,
    },
  }
}

/**
 * Validate an `action: 'report'` call.
 * @param {Record<string, unknown>} args Model arguments.
 * @returns {{ok: true, value: object} | {ok: false, error: string}}
 */
export function validateReport(args) {
  const raw = args?.report
  if (raw === null || typeof raw !== 'object') return err('report 必须是对象，包含 task_understanding、acceptance_criteria 等字段。')
  const taskUnderstanding = str(raw.task_understanding)
  if (taskUnderstanding === '') return err('report.task_understanding 不能为空。')
  const acceptanceCriteria = strList(raw.acceptance_criteria)
  if (acceptanceCriteria.length === 0) return err('report.acceptance_criteria 至少 1 条可验收的标准。')
  return {
    ok: true,
    value: {
      taskUnderstanding,
      constraints: strList(raw.constraints),
      acceptanceCriteria,
      changes: strList(raw.changes),
      outOfScope: strList(raw.out_of_scope),
      openRisks: strList(raw.open_risks),
      persist: args?.persist === 'append' ? 'append' : 'overwrite',
    },
  }
}

/**
 * Parse the JSON payload the modal sends through the answer command.
 * @param {string} raw Command input.
 * @returns {{ok: true, value: {callId: string, verb: string, selected: string[], custom: string}} | {ok: false, error: string}}
 */
export function parseAnswerLine(raw) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (text === '') return err('缺少答案载荷。')
  let payload
  try {
    payload = JSON.parse(text)
  } catch {
    return err('答案载荷不是合法 JSON。')
  }
  if (payload === null || typeof payload !== 'object') return err('答案载荷必须是对象。')
  const callId = str(payload.callId)
  if (callId === '') return err('答案载荷缺少 callId。')
  const verb = str(payload.verb) || 'select'
  if (!['select', 'custom', 'confirm', 'revise', 'cancel', 'question', 'refine', 'stop'].includes(verb)) return err(`未知操作：${verb}`)
  const images = normalizeImages(payload.images)
  return {
    ok: true,
    value: {
      callId,
      verb,
      selected: strList(payload.selected),
      custom: str(payload.custom),
      images: images.images,
      rejectedImages: images.rejected,
    },
  }
}

/**
 * Whether a tool call is allowed while the alignment modal is open.
 * @param {string} name Executing tool name.
 * @param {{allowedTools?: readonly string[], allowedPrefixes?: readonly string[]}} [cfg]
 * @returns {boolean}
 */
export function isReadOnlyTool(name, cfg = {}) {
  if (typeof name !== 'string' || name === '') return false
  const tools = cfg.allowedTools ?? DEFAULT_READ_ONLY_TOOLS
  const prefixes = cfg.allowedPrefixes ?? DEFAULT_READ_ONLY_PREFIXES
  if (tools.includes(name)) return true
  return prefixes.some((prefix) => name.startsWith(prefix))
}

/**
 * Remaining mandatory rounds.
 * @param {number} answered Completed question rounds.
 * @param {number} [minRounds]
 * @returns {number}
 */
export function roundsRemaining(answered, minRounds = MIN_ROUNDS) {
  const done = Number.isFinite(answered) ? answered : 0
  return Math.max(0, minRounds - done)
}

/**
 * Absolute report path inside the workspace.
 * @param {string} root Workspace directory.
 * @param {string} [relative] Configured relative path.
 * @returns {string}
 */
export function requirementsPath(root, relative = DEFAULT_REQUIREMENTS_FILE) {
  const cleaned = String(relative || DEFAULT_REQUIREMENTS_FILE).replace(/^[\\/]+/u, '')
  return path.join(root, cleaned)
}

/**
 * Whether a side answer admits that it is missing conversation context, which
 * is the trigger for the second, wider pass over the session log. The model is
 * never asked to emit a marker: this reads the answer it already wrote.
 * @param {string} text Streamed answer text.
 * @returns {boolean}
 */
export function needsMoreContext(text) {
  const value = typeof text === 'string' ? text : ''
  if (value.trim() === '') return false
  return /信息不足|上下文不足|缺少(必要)?的?(信息|上下文|背景)|不(知道|清楚)(你)?(之前|前面|刚才)|无法(判断|确定)(你)?(说的是|指)|需要(更多|补充)的?(上下文|背景)/iu.test(value)
}

/**
 * Surface a stream's terminal `finish` reason as a thrown error.
 *
 * The LLM service reports adapter, dispatch and iteration failures as a final
 * `{type:'finish', reason:{kind:'error'|'aborted', failure}}` chunk — it never
 * throws from the async iterable. Ignoring that chunk leaves the side panel on
 * an empty bubble with no explanation, so the failure is re-thrown here and
 * lands in the callers' existing `catch` paths.
 * @param {unknown} reason The `finish` chunk's reason, if any.
 * @returns {void}
 * @throws {Error} When the reason is an error or an abort with a message.
 */
export function throwFinishFailure(reason) {
  if (reason === null || typeof reason !== 'object') return
  const kind = reason.kind
  // Finish reasons are merge-extensible: only the two failure kinds throw, and
  // an unknown kind from a future adapter is treated as a normal finish.
  if (kind !== 'error' && kind !== 'aborted') return
  const failure = reason.failure !== null && typeof reason.failure === 'object' ? reason.failure : {}
  const code = typeof failure.code === 'string' && failure.code !== '' ? ` [${failure.code}]` : ''
  const status = Number.isFinite(failure.status) ? `（HTTP ${failure.status}）` : ''
  const message = typeof failure.message === 'string' && failure.message !== '' ? failure.message : '未知原因'
  throw new Error(`模型调用${kind === 'aborted' ? '被中断' : '失败'}${code}${status}：${message}`)
}

/**
 * Render the last few conversational messages as plain text, so the side
 * answer can ground itself in this session. Tool traffic, reasoning and
 * empty messages are skipped.
 * @param {readonly any[]} events Session events, oldest first.
 * @param {number} [limit] Maximum number of messages to keep.
 * @returns {string} Digest text, empty when nothing is available.
 */
export function digestMessages(events, limit = 10) {
  const list = Array.isArray(events) ? events : []
  const wanted = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 10
  const lines = []
  for (let index = list.length - 1; index >= 0 && lines.length < wanted; index -= 1) {
    const event = list[index]
    const type = event?.type
    if (type !== 'user/message' && type !== 'assistant/message') continue
    const data = event?.data ?? {}
    const message = type === 'assistant/message' ? data.message ?? {} : data
    const content = Array.isArray(message?.content) ? message.content : []
    const text = content
      .filter((block) => block?.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text)
      .join(' ')
      .trim()
    if (text === '') continue
    const role = message.role === 'assistant' ? 'AI' : '用户'
    lines.unshift(`- ${role}：${text.length > 600 ? `${text.slice(0, 600)}…` : text}`)
  }
  return lines.join('\n')
}

/**
 * Build the prompt sent to the side panel's model.
 *
 * Two different intents reach the panel: a question about the modal ("为什么
 * 这么问？各选项差在哪？") and an ordinary question ("什么是流式回答？"). If the
 * modal context is allowed to lead, the model answers the context and ignores
 * the actual question — that is exactly the bug this ordering fixes: the
 * question goes first, everything else is labelled as reference.
 *
 * @param {object} input
 * @param {string} input.question What the user just typed.
 * @param {any} [input.pending] Pending question of the modal, when there is one.
 * @param {string} [input.context] Digest of the recent conversation.
 * @param {string} [input.history] Earlier side-panel exchange.
 * @returns {string}
 */
export function buildSidePrompt({ question, pending = null, context = '', history = '' } = {}) {
  const blocks = [`用户此刻的问题：${String(question ?? '').trim()}`]
  const modal = []
  if (pending?.question) modal.push(`弹窗当前的问题：${pending.question}`)
  if (pending?.understanding) modal.push(`AI 的理解：${pending.understanding}`)
  if (Array.isArray(pending?.blindSpots) && pending.blindSpots.length > 0) {
    modal.push(`AI 列出的盲区：${pending.blindSpots.join('；')}`)
  }
  if (Array.isArray(pending?.options) && pending.options.length > 0) {
    const labels = pending.options.map((option) => option?.label).filter((label) => typeof label === 'string' && label !== '')
    if (labels.length > 0) modal.push(`可选项：${labels.join(' / ')}`)
  }
  if (modal.length > 0) blocks.push(`\n以下是弹窗里的背景（只在问题与它相关时才使用，否则忽略）：\n${modal.join('\n')}`)
  if (context) blocks.push(`\n这段对话最近的往来（仅供参考，不要复述）：\n${context}`)
  if (history) blocks.push(`\n此前侧栏问答：\n${history}`)
  return blocks.join('\n')
}

/**
 * Combine an existing report file with a freshly generated report.
 *
 * `overwrite` (the default) replaces the file, so the artifact always answers
 * "what did we agree on last time". `append` keeps the previous content and
 * starts a new section, which is what someone wants when they asked to keep a
 * history of alignments inside the same project.
 *
 * @param {string} existing Current file content ('' when the file is absent).
 * @param {string} markdown Newly generated report.
 * @returns {string}
 */
export function mergeReport(existing, markdown) {
  const incoming = String(markdown ?? '')
  let previous = String(existing ?? '')
  const bom = previous.startsWith('\uFEFF') ? '\uFEFF' : ''
  if (bom !== '') previous = previous.slice(1)
  const trimmed = previous.replace(/\s+$/u, '')
  if (trimmed === '') return incoming
  return `${bom}${trimmed}\n\n---\n\n${incoming}`
}

/**
 * Compile one author-facing schema node into raw JSON Schema.
 *
 * `ctx.tools.register` expects raw JSON Schema in `parameters`; the SDK's
 * `defineTool` normally performs this conversion, but importing the SDK would
 * make the plugin fail to load when it is installed as a linked directory
 * outside the Harness package tree. This mirrors that conversion: per-property
 * `required: true` is collected into a sibling array.
 *
 * @param {unknown} node Author-facing node.
 * @returns {unknown}
 */
export function compileSchemaNode(node) {
  if (node === null || typeof node !== 'object') return node
  const compiled = {}
  for (const [key, value] of Object.entries(node)) {
    if (key === 'required') continue
    if (key === 'properties' && value !== null && typeof value === 'object') {
      const properties = {}
      const required = []
      for (const [name, child] of Object.entries(value)) {
        properties[name] = compileSchemaNode(child)
        if (child !== null && typeof child === 'object' && child.required === true) required.push(name)
      }
      compiled.properties = properties
      if (required.length > 0) compiled.required = required
      continue
    }
    if (key === 'items') {
      compiled.items = compileSchemaNode(value)
      continue
    }
    compiled[key] = value
  }
  return compiled
}

/**
 * Compile the implicit parameter object into raw JSON Schema.
 * @param {Record<string, unknown>} spec Per-property author nodes.
 * @returns {{type: 'object', properties: Record<string, unknown>, required?: string[]}}
 */
export function parameterJsonSchema(spec) {
  const root = compileSchemaNode({ properties: spec })
  return {
    type: 'object',
    properties: root.properties ?? {},
    ...(root.required === undefined ? {} : { required: root.required }),
  }
}

/**
 * Render one round's question/answer pair.
 * @param {object} entry Transcript entry.
 * @param {number} index Zero-based position.
 * @returns {string[]}
 */
function renderRound(entry, index) {
  const lines = [`### 第 ${index + 1} 轮`, '']
  lines.push(`- 问题：${entry.question}`)
  if (Array.isArray(entry.options) && entry.options.length > 0) {
    lines.push(`- 候选：${entry.options.map((option) => option.label).join(' / ')}`)
  }
  lines.push(`- 用户回答：${entry.answer}`)
  lines.push('')
  return lines
}

/**
 * Render the alignment report. The same text is shown in the modal and
 * persisted to `.dsh/requirements.md`.
 * @param {object} input Report inputs.
 * @returns {string}
 */
export function composeReport(input) {
  const {
    taskUnderstanding = '',
    constraints = [],
    acceptanceCriteria = [],
    changes = [],
    outOfScope = [],
    openRisks = [],
    transcript = [],
    sessionId = '',
    cwd = '',
    generatedAt = '',
    roundCount = transcript.length,
  } = input ?? {}
  const lines = []
  lines.push('# 需求对齐报告', '')
  lines.push(`> 由 dsh-requirement-aligner 生成于 ${generatedAt || '（未记录时间）'}。`, '')
  lines.push('| 项目 | 值 |', '| --- | --- |')
  lines.push(`| 会话 | ${sessionId || '（未知）'} |`)
  lines.push(`| 工作目录 | ${cwd || '（未知）'} |`)
  lines.push(`| 追问轮次 | ${roundCount} |`)
  lines.push('')
  lines.push('## 任务理解', '', taskUnderstanding || '（未填写）', '')
  const section = (title, items, empty) => {
    lines.push(`## ${title}`, '')
    if (items.length === 0) lines.push(empty)
    else for (const item of items) lines.push(`- ${item}`)
    lines.push('')
  }
  section('确认的约束条件', constraints, '（用户未提出额外约束）')
  section('验收标准', acceptanceCriteria.map((item) => `[ ] ${item}`), '（未填写）')
  section('变更记录', changes, '（无中途变更）')
  section('范围外', outOfScope, '（未声明）')
  section('待解决风险', openRisks, '（无）')
  lines.push('## 追问记录', '')
  if (transcript.length === 0) lines.push('（本轮对齐未记录问答）', '')
  else transcript.forEach((entry, index) => lines.push(...renderRound(entry, index)))
  return lines.join('\n')
}

/**
 * Fold one session event into the projection state.
 *
 * Contract: return the same reference when the event changes nothing, so the
 * projection registry does no downstream work.
 *
 * @param {object} state Current state.
 * @param {object} event Session event.
 * @returns {object} New or unchanged state.
 */
export function foldProjection(state, event) {
  const data = event?.data
  switch (event?.type) {
    case 'tool/call': {
      if (data?.name !== TOOL_NAME) return state
      let args
      try {
        args = JSON.parse(data.arguments)
      } catch {
        return state
      }
      if (args === null || typeof args !== 'object') return state
      if (args.action === 'ask') {
        const pending = {
          callId: String(data.callId),
          phase: 'question',
          round: (state.answered ?? 0) + 1,
          understanding: str(args.understanding),
          blindSpots: strList(args.blind_spots),
          question: str(args.question),
          options: normalizeOptions(args.options),
          allowCustom: args.allow_custom !== false,
          multiSelect: args.multi_select === true,
        }
        return { ...state, pending }
      }
      if (args.action === 'report') {
        const report = args.report !== null && typeof args.report === 'object' ? args.report : {}
        const pending = {
          callId: String(data.callId),
          phase: 'report',
          round: state.answered ?? 0,
          report: {
            taskUnderstanding: str(report.task_understanding),
            constraints: strList(report.constraints),
            acceptanceCriteria: strList(report.acceptance_criteria),
            changes: strList(report.changes),
            outOfScope: strList(report.out_of_scope),
            openRisks: strList(report.open_risks),
          },
        }
        return { ...state, pending }
      }
      return state
    }
    case 'tool/result': {
      const pending = state.pending
      if (!pending || data?.message?.toolCallId !== pending.callId) return state
      const failed = data?.message?.isError === true
      // The tool's `presentationMeta` marks a real answered round; a cancelled
      // or otherwise un-answered round must not advance the counter.
      const meta = data?.meta
      const countedByMeta = meta !== null && typeof meta === 'object' && typeof meta.counted === 'boolean'
        ? meta.counted
        : true
      const counted = pending.phase === 'question' && !failed && countedByMeta
      // The Host is the authority on how far the current alignment has got: it
      // resets its own transcript when an alignment ends, so its `round` is the
      // number to trust. The projection replays the whole session, and a plain
      // increment would count every historical round again (the badge once read
      // "第 12 轮" for a first question after a restart).
      const roundMeta = meta !== null && typeof meta === 'object' ? Number(meta.round) : Number.NaN
      const answered = counted
        ? (Number.isFinite(roundMeta) && roundMeta > 0 ? roundMeta : (state.answered ?? 0) + 1)
        : (state.answered ?? 0)
      return { ...state, pending: null, answered }
    }
    case 'command/run': {
      if (data?.name !== ANSWER_COMMAND) return state
      const commandIds = [...(state.commandIds ?? []), String(data.commandId)].slice(-8)
      return { ...state, commandIds }
    }
    case 'command/done': {
      if (!(state.commandIds ?? []).includes(String(data?.commandId))) return state
      if (data?.kind !== 'success') return state
      const text = typeof data?.text === 'string' ? data.text : ''
      const at = text.lastIndexOf(SAVED_PREFIX)
      if (at >= 0) {
        const savedPath = text.slice(at + SAVED_PREFIX.length).trim()
        if (savedPath === '') return state
        // A finished alignment restarts its round counter on the Host side, so
        // the projection must restart with it.
        return { ...state, answered: 0, confirmed: { path: savedPath, seq: Number(event?.seq ?? 0) } }
      }
      if (text.includes('取消需求对齐')) {
        return (state.answered ?? 0) === 0 ? state : { ...state, answered: 0 }
      }
      return state
    }
    default:
      return state
  }
}
