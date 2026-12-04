/**
 * Host half of `dsh-requirement-aligner`.
 *
 * Registers:
 * - tool `requirement_align` — blocks inside a centered modal while the user
 *   answers, and afterwards gates the report on the confirmed rounds;
 * - command `requirement-align-answer` — the only channel the modal uses to
 *   hand an answer back (client → Host);
 * - session projection `requirement-align` — the single state source the modal
 *   renders from, rebuilt from the session log after a page refresh;
 * - a per-agent tool guard that keeps the session in read-only isolation from
 *   the first modal until the user confirms.
 *
 * @module dsh-requirement-aligner
 */

import { promises as fsp } from 'node:fs'
import path from 'node:path'

import {
  ANSWER_COMMAND,
  DEFAULT_READ_ONLY_PREFIXES,
  DEFAULT_READ_ONLY_TOOLS,
  DEFAULT_REQUIREMENTS_FILE,
  MAX_OPTIONS,
  MIN_ROUNDS,
  PASSTHROUGH_SCHEMA,
  PROJECTION_KEY,
  READY_COMMAND,
  SAVED_PREFIX,
  SIDE_STATE_COMMAND,
  STATUS_COMMAND,
  TOOL_NAME,
  composeReport,
  decodeDataUrl,
  digestMessages,
  foldProjection,
  initialState,
  isReadOnlyTool,
  mergeReport,
  needsMoreContext,
  normalizeImages,
  parameterJsonSchema,
  parseAnswerLine,
  requirementsPath,
  roundsRemaining,
  throwFinishFailure,
  validateAsk,
  validateReport,
} from './logic.js'

/** Process-wide flow registry, shared by every plugin instance (see `flows`). */
const FLOW_REGISTRY = Symbol.for('dsh-requirement-aligner.flows')

/** Stable Cordis plugin name (matches the bundle row id in the patch). */
export const name = 'requirement-aligner'

/** Services this plugin needs before `apply` runs. */
export const inject = ['tools', 'commands', 'sessionProjections', 'systemPrompt']

const TOOL_DESCRIPTION = [
  'Requirement alignment gate for ambiguous or changing requirements.',
  'Call this the moment the task is ambiguous, the user changes a requirement mid-task,',
  'an execution conflict appears, or you are unsure what to do — never guess and continue.',
  'Unsure is unsure: a missing tool, an unknown path, an unconfirmed version, or more than one',
  'plausible reading of the request all count as "unsure" — call this tool instead of trying something cheap.',
  '`ask` opens a blocking centered modal: state your understanding and blind spots, then ask exactly ONE',
  'key question with 2-3 concrete options. At least [minRounds] rounds are required before `report`.',
  'While a modal is open the Host blocks every mutating or executing tool (read/search/ask tools stay usable),',
  'so do not try to write files or run commands. When the user confirms the report, the Host saves',
  '`.dsh/requirements.md`, leaves read-only isolation and switches on Plan mode — queued until the end of',
  'that turn, so do NOT call exit_plan_mode in the same turn; hand control back and plan from the next message.',
  'Skip this tool for simple, unambiguous tasks.',
  'For `report`, `persist` defaults to `overwrite` (the file keeps only the latest agreement);',
  'pass `persist: "append"` to keep the previous content and add this report as a new section.',
].join(' ')

const PARAMETERS = {
  action: {
    type: 'string',
    required: true,
    enum: ['ask', 'report'],
    description: 'ask = open the modal with one question; report = submit the structured alignment report for confirmation.',
  },
  understanding: {
    type: 'string',
    description: 'ask only: your current understanding of the situation, in the user’s language.',
  },
  blind_spots: {
    type: 'array',
    items: { type: 'string' },
    description: 'ask only: what you do not know or cannot decide without the user.',
  },
  question: {
    type: 'string',
    description: 'ask only: exactly one key question this round.',
  },
  options: {
    type: 'array',
    items: {
      type: 'object',
      additionalProperties: true,
      properties: {
        label: { type: 'string', required: true, description: 'Short concrete choice.' },
        description: { type: 'string', description: 'One-line consequence of this choice.' },
      },
    },
    description: 'ask only: 2-3 concrete options rendered as buttons; the user may still type a custom answer.',
  },
  allow_custom: {
    type: 'boolean',
    description: 'ask only: whether the modal offers free-form input (default true).',
  },
  multi_select: {
    type: 'boolean',
    description: 'ask only: let the user pick several options in one round (default false = single choice).',
  },
  dry_run: {
    type: 'boolean',
    description: 'ask only: report whether the modal UI is ready (handshake fresh) without opening or locking anything.',
  },
  report: {
    type: 'object',
    additionalProperties: true,
    properties: {
      task_understanding: { type: 'string', required: true, description: 'The agreed task in one paragraph.' },
      constraints: { type: 'array', items: { type: 'string' }, description: 'Confirmed constraints.' },
      acceptance_criteria: { type: 'array', items: { type: 'string' }, description: 'Checkable acceptance criteria.' },
      changes: { type: 'array', items: { type: 'string' }, description: 'Requirement changes confirmed during this alignment.' },
      out_of_scope: { type: 'array', items: { type: 'string' }, description: 'Explicitly excluded work.' },
      open_risks: { type: 'array', items: { type: 'string' }, description: 'Known risks or open questions.' },
    },
    description: 'report only: the structured report shown in the modal and persisted to disk.',
  },
  persist: {
    type: 'string',
    enum: ['overwrite', 'append'],
    description:
      'report only: `overwrite` (default) replaces the file so it holds the latest agreement; `append` keeps the existing content and adds this report as a new section.',
  },
}

/**
 * Build the registry-ready tool definition without the SDK helper.
 * @param {object} options Tool options.
 * @returns {object}
 */
function defineToolShim(options) {
  return {
    name: options.name,
    description: options.description,
    parameters: parameterJsonSchema(options.parameters),
    output: {
      schema: options.output.schema,
      render: options.output.render,
      ...(typeof options.output.presentationMeta === 'function'
        ? { presentationMeta: options.output.presentationMeta }
        : {}),
    },
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(typeof options.isConcurrencySafe === 'function' ? { isConcurrencySafe: options.isConcurrencySafe } : {}),
    execute: options.execute,
  }
}

const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: true,
  properties: {
    answered: { type: 'boolean' },
    cancelled: { type: 'boolean' },
    round: { type: 'number' },
    question: { type: 'string' },
    answer: { type: 'string' },
    saved: { type: 'boolean' },
    path: { type: 'string' },
    action: { type: 'string' },
    note: { type: 'string' },
    next: { type: 'string' },
    reason: { type: 'string' },
  },
}

const POLICY = [
  '需求对齐闸门（dsh-requirement-aligner）',
  '判定顺序（从上到下，命中即停）：',
  '1. 需求明确、简单、只有一种合理解读：直接执行，不要调用本工具。',
  '2. 存在多种合理解读，或用户中途新增/变更需求，或前后要求互相矛盾：必须调用 requirement_align，禁止先做再问。',
  '3. 我自己不确定该怎么做（最高优先级）：必须调用，禁止按最省事的方式猜一个继续。工具缺失、路径不明、版本不清、行为无法确认，都算这一类。',
  '- ask：先写 understanding 与 blind_spots，再问 1 个关键问题，给 2–3 个具体选项；至少完成 3 轮后才能 report。',
  '- 弹窗打开期间处于只读隔离：写文件、执行命令一律被 Host 拒绝。不要绕过，也不要创建临时文件。',
  '- 用户点击「确认开工」后，Host 会自动保存 .dsh/requirements.md 并进入 Plan 模式；此时用 exit_plan_mode 提交实施方案。',
].join('\n')

/**
 * Read one Error's message without assuming its shape.
 * @param {unknown} error Thrown value.
 * @returns {string}
 */
function messageOf(error) {
  if (error instanceof Error && error.message) return error.message
  return String(error)
}

/**
 * Normalize the plugin row config.
 * @param {unknown} config Raw config from the Cordis row.
 * @returns {{minRounds: number, maxOptions: number, answerTimeoutMs: number, requirementsFile: string, allowedTools: string[], allowedPrefixes: string[]}}
 */
function normalizeConfig(config) {
  const raw = config !== null && typeof config === 'object' ? config : {}
  const positive = (value, fallback) => (Number.isFinite(value) && value > 0 ? Math.trunc(value) : fallback)
  return {
    minRounds: Math.max(1, positive(raw.minRounds, MIN_ROUNDS)),
    maxOptions: Math.max(2, Math.min(MAX_OPTIONS, positive(raw.maxOptions, MAX_OPTIONS))),
    answerTimeoutMs: positive(raw.answerTimeoutMs, 15 * 60 * 1000),
    sideAnswerTimeoutMs: positive(raw.sideAnswerTimeoutMs, 2 * 60 * 1000),
    maxSideImages: Math.max(0, Math.min(6, positive(raw.maxSideImages ?? 0, 3))),
    maxSideImageBytes: positive(raw.maxSideImageBytes, 2 * 1024 * 1024),
    uiTtlMs: Number.isFinite(raw.uiTtlMs) && raw.uiTtlMs >= 0 ? Math.floor(raw.uiTtlMs) : 0,
    requirementsFile: typeof raw.requirementsFile === 'string' && raw.requirementsFile.trim() !== ''
      ? raw.requirementsFile.trim()
      : DEFAULT_REQUIREMENTS_FILE,
    allowedTools: Array.isArray(raw.allowedTools) ? raw.allowedTools.map((item) => String(item)) : [...DEFAULT_READ_ONLY_TOOLS],
    allowedPrefixes: Array.isArray(raw.allowedPrefixes) ? raw.allowedPrefixes.map((item) => String(item)) : [...DEFAULT_READ_ONLY_PREFIXES],
  }
}

/**
 * Register the requirement-alignment gate.
 * @param {import('@deepseek-ai/cordis').Context} ctx Plugin context.
 * @param {unknown} [config] Row config.
 */
export async function apply(ctx, config = {}) {
  const cfg = normalizeConfig(config)
  // Process-wide: a plugin reload must not leave an old guard reading a stale,
  // still-locked record — that would lock every write tool until the window
  // restarts, with no tool left able to clear it.
  const flows = globalThis[FLOW_REGISTRY] instanceof Map
    ? globalThis[FLOW_REGISTRY]
    : (globalThis[FLOW_REGISTRY] = new Map())
  const guarded = new WeakSet()
  const disposers = []

  ctx.effect(() => () => {
    for (const dispose of disposers) {
      try {
        dispose()
      } catch {
        /* cleanup must never mask a load failure */
      }
    }
    flows.clear()
  })

  const sessionIdOf = (agent) => String(agent?.id ?? '')

  /*
   * Client handshake table: session id → last time the modal half announced it
   * is mounted. Locking a session whose UI never announced itself would block
   * every mutating tool behind a modal that cannot be rendered, so the tool
   * fails fast instead.
   */
  const uiReady = new Map()
  /*
   * Readiness is "this page has loaded the modal half at least once since the
   * plugin loaded". A time-to-live here would expire while the user is simply
   * away from the keyboard, which is the one moment the gate would most want to
   * work — so the default (uiTtlMs = 0) never expires. Set a positive uiTtlMs
   * only if you really want the handshake to go stale.
   */
  const uiFresh = (id) => (cfg.uiTtlMs > 0
    ? Date.now() - (uiReady.get(id) ?? 0) < cfg.uiTtlMs
    : uiReady.has(id))
  const UI_MISSING = '客户端弹窗界面尚未就绪（未收到界面握手）：请让用户在 Harness 窗口按 Ctrl+R 重新加载界面后再调用。'
    + '本次调用未锁定任何工具。'

  const sessionOf = (agent) => {
    if (agent?.session) return agent.session
    try {
      return ctx.get('agents')?.get?.(agent?.id)?.session
    } catch {
      return undefined
    }
  }

  const workspaceRoot = (agent) => {
    const session = sessionOf(agent)
    try {
      const holder = ctx.get('workingDirectory')
      if (holder && session) return holder.get(session)
    } catch {
      /* fall through to the recorded directory */
    }
    const cwd = session?.header?.cwd
    if (typeof cwd === 'string' && cwd !== '') return cwd
    return process.cwd()
  }

  const flowOf = (id) => {
    let flow = flows.get(id)
    if (!flow) {
      flow = { locked: false, pending: null, transcript: [], report: null, side: null }
      flows.set(id, flow)
    }
    return flow
  }

  /**
   * Live side-chat state of one session: the modal's "ask the AI" lane.
   * Messages stream in from `ctx.llm` and are polled by the client, which has
   * no push channel of its own.
   * @param {object} flow Session flow record.
   * @returns {object}
   */
  const sideOf = (flow) => {
    if (!flow.side) {
      flow.side = {
        status: 'idle',
        messages: [],
        error: '',
        abort: null,
        note: '',
        lastQuestion: '',
        contextLimit: 5,
        escalated: false,
        timing: null,
      }
    }
    return flow.side
  }

  /**
   * Snapshot handed to the polling command.
   * @param {object} flow Session flow record.
   * @returns {object}
   */
  const sideSnapshot = (flow) => {
    const side = sideOf(flow)
    return {
      status: side.status,
      error: side.error,
      note: side.note,
      contextLimit: side.contextLimit,
      canRefine: side.status === 'idle' && side.lastQuestion !== '' && side.contextLimit < 30,
      timing: side.timing,
      messages: side.messages.map((message) => ({
        id: message.id,
        role: message.role,
        text: message.text,
        images: Array.isArray(message.images) ? message.images : [],
      })),
      question: flow.pending ? flow.pending.question : '',
      pending: Boolean(flow.pending),
    }
  }

  /**
   * Stop an in-flight side answer: the round settled, so its explanation is moot.
   * @param {object} flow Session flow record.
   */
  const stopSide = (flow) => {
    const side = flow.side
    if (!side) return
    if (side.abort) {
      try {
        side.abort.abort()
      } catch {
        /* already aborted */
      }
      side.abort = null
    }
    if (side.status === 'streaming') side.status = 'idle'
  }

  /**
   * Render the last few conversational messages as plain text so the side
   * answer knows what this session is about. Tool traffic and reasoning are
   * skipped: they are noise for an explanation, and they would blow the budget.
   * @param {object} agent Invoking agent.
   * @param {number} [limit] Maximum number of messages to keep.
   * @returns {string} Digest text, empty when nothing is available.
   */
  const conversationDigest = (agent, limit = 10) => {
    let events = []
    try {
      const session = sessionOf(agent)
      events = Array.isArray(session?.events) ? session.events : []
    } catch {
      return ''
    }
    return digestMessages(events, limit)
  }

  /**
   * Stream one explanation into the side chat using the session's own model
   * route. This call sits outside the session: it never appends events, never
   * touches the transcript, and never counts as a round.
   * @param {object} agent Invoking agent (for the model route).
   * @param {object} flow Session flow record.
   * @param {string} text The user's question.
   * @param {{limit?: number, replace?: boolean, escalated?: boolean}} [options]
   *   `limit` is how many recent messages to attach, `replace` overwrites the
   *   last answer instead of adding a bubble, `escalated` marks the wider retry.
   */
  /**
   * Reasoning effort for side answers and the probe.
   *
   * The session's own route runs at `reasoningEffort: high` on some models; with
   * thinking on, the model streams only `reasoning-delta` for tens of seconds
   * while `text-delta` stays empty, so the panel sits on "正在请求模型…" and a
   * 96-token probe can finish with zero text. Side answers are short
   * explanations, so they run with thinking off and start streaming at once.
   */
  const SIDE_REASONING_EFFORT = 'off'

  /**
   * Write one line of side-answer diagnostics to the OS temp directory.
   *
   * The side answer runs outside the session, so nothing about it reaches the
   * session log; when it stalls there is no other evidence to read. This log is
   * best-effort and never throws into the answer path.
   * @param {object} event Structured record to append.
   */
  const sideDebug = (event) => {
    try {
      const file = path.join(process.env.TEMP || process.env.TMP || '.', 'requirement-aligner-side.log')
      void fsp.appendFile(file, `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`)
    } catch {
      /* diagnostics must never break the answer */
    }
  }

  /** How long the side answer waits for its first chunk before giving up. */
  const SIDE_FIRST_CHUNK_TIMEOUT_MS = 15000

  /**
   * Side-chat polls arrive every 150ms. Log the first few, every fortieth, and
   * any poll whose status or accumulated answer length changed: once the
   * diagnostic file is cleared the counter is already past the prefix, so
   * change-driven lines are what tell a frozen panel from a broken transport.
   */
  let statePollCount = 0
  let lastPollSnapshot = null

  const startSideAnswer = (agent, flow, text, options = {}) => {
    const side = sideOf(flow)
    const session = sessionOf(agent)
    let sessionId
    try {
      sessionId = typeof session?.id === 'string' ? session.id : undefined
    } catch {
      sessionId = undefined
    }
    let route = null
    try {
      route = session?.requestHeader?.()?.config ?? null
    } catch {
      route = null
    }
    const llm = ctx.get('llm')
    const stamp = Date.now()
    const replace = options.replace === true
    const images = Array.isArray(options.images) ? options.images : []
    side.lastQuestion = text
    side.contextLimit = Number.isFinite(options.limit) && options.limit > 0 ? Math.floor(options.limit) : 5
    if (options.escalated === true) side.escalated = true
    if (!replace) {
      side.messages.push({
        id: `u${stamp}`,
        role: 'user',
        text,
        images: images.map((image) => ({ name: image.name, dataUrl: image.dataUrl })),
      })
    }
    if (!llm || typeof llm.stream !== 'function' || !route?.provider || !route?.model) {
      side.status = 'error'
      side.error = '侧栏暂不可用：取不到当前会话的模型路由。'
      side.messages.push({
        id: `a${stamp}`,
        role: 'assistant',
        text: '抱歉，这次没法在不打断主对话的前提下调用模型。你可以直接作答，或把疑问写进自定义回答。',
      })
      return
    }
    const existing = replace
      ? [...side.messages].reverse().find((message) => message.role === 'assistant')
      : null
    const target = existing ?? { id: `a${stamp}`, role: 'assistant', text: '' }
    target.text = ''
    if (!existing) side.messages.push(target)
    side.error = ''
    side.stopped = false
    side.status = 'streaming'
    const controller = new AbortController()
    side.abort = controller
    const pending = flow.pending
    const history = side.messages
      .slice(0, -1)
      .map((message) => `${message.role === 'user' ? '用户' : 'AI'}：${message.text}`)
      .join('\n')
    const system = [
      '你是需求对齐弹窗里的「解释助手」。用户看不懂 AI 提的问题，正在向你追问。',
      '只做解释：用一两段白话讲清这个问题在问什么、为什么这么问、每个选项的实际差别。',
      '参考下面给出的「这段对话最近的往来」，把回答落到这次会话的具体任务上；不要复述整段对话，也不要凭空编造没出现过的内容。',
      '不要催促用户作答，不要替用户做决定，不要输出与解释无关的客套话。',
      '回答用中文，尽量短。',
    ].join('\n')
    const context = conversationDigest(agent, side.contextLimit)
    const prompt = [
      pending?.question ? `弹窗当前的问题：${pending.question}` : '',
      pending?.understanding ? `AI 的理解：${pending.understanding}` : '',
      (pending?.blindSpots ?? []).length > 0 ? `AI 列出的盲区：${pending.blindSpots.join('；')}` : '',
      (pending?.options ?? []).length > 0 ? `可选项：${pending.options.map((option) => option.label).join(' / ')}` : '',
      context ? `\n这段对话最近的往来（用来理解上下文）：\n${context}` : '',
      history ? `\n此前侧栏问答：\n${history}` : '',
      `\n用户这次的问题：${text}`,
    ].filter(Boolean).join('\n')
    const timeout = setTimeout(() => controller.abort(), Math.max(30000, Number(cfg.sideAnswerTimeoutMs) || 120000))
    side.timing = {
      startedAt: Date.now(),
      firstChunkAt: null,
      finishedAt: null,
      chars: 0,
      model: `${route.provider}/${route.model}`,
      images: images.length,
    }
    const buildContent = (withImages) => {
      const blocks = [{ type: 'text', text: prompt }]
      if (withImages) {
        for (const image of images) {
          if (image?.ref) blocks.push({ type: 'image', attachment: image.ref })
        }
      }
      return blocks
    }
    ;(async () => {
      let stalled = false
      const run = async (withImages) => {
        const startedAt = Date.now()
        let chunks = 0
        const types = {}
        // A provider that accepts the request but never answers leaves the
        // panel on "正在请求模型…" forever; abort and say so instead.
        const abortOnStall = setTimeout(() => {
          if (chunks > 0) return
          stalled = true
          sideDebug({ stage: 'watchdog', ms: Date.now() - startedAt, sessionId })
          controller.abort(new Error('侧栏首字超时'))
        }, SIDE_FIRST_CHUNK_TIMEOUT_MS)
        try {
          const stream = llm.stream({
            provider: route.provider,
            model: route.model,
            reasoningEffort: SIDE_REASONING_EFFORT,
            sessionId,
            purpose: 'requirement-aligner-side',
            maxTokens: 700,
            system,
            messages: [{ role: 'user', content: buildContent(withImages) }],
            signal: controller.signal,
          })
          sideDebug({
            stage: 'stream-created',
            ms: Date.now() - startedAt,
            sessionId,
            route: `${route.provider}/${route.model}`,
            promptChars: prompt.length,
            withImages,
          })
          let finish = null
          for await (const chunk of stream) {
            chunks += 1
            const type = typeof chunk?.type === 'string' ? chunk.type : 'unknown'
            types[type] = (types[type] ?? 0) + 1
            if (chunks <= 5) {
              sideDebug({
                stage: 'chunk',
                n: chunks,
                type,
                chars: typeof chunk?.text === 'string' ? chunk.text.length : 0,
                ms: Date.now() - startedAt,
              })
            }
            if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
              if (side.timing && side.timing.firstChunkAt === null) side.timing.firstChunkAt = Date.now()
              target.text += chunk.text
              if (side.timing) side.timing.chars = target.text.length
            } else if (chunk?.type === 'finish') {
              finish = chunk.reason ?? null
            }
          }
          sideDebug({
            stage: 'loop-end',
            ms: Date.now() - startedAt,
            chunks,
            types,
            finish: finish === null ? null : (finish?.kind ?? String(finish)),
          })
          // Provider/transport failures end the stream as a terminal `finish`
          // chunk rather than a throw; without this the bubble would stay empty.
          throwFinishFailure(finish)
        } catch (error) {
          sideDebug({
            stage: 'run-error',
            ms: Date.now() - startedAt,
            chunks,
            types,
            message: messageOf(error),
          })
          throw error
        } finally {
          clearTimeout(abortOnStall)
        }
      }
      try {
        try {
          await run(images.length > 0)
        } catch (streamError) {
          const rejectedImages = images.length > 0 && /UNSUPPORTED_CONTENT|does not support images?|image input/i.test(messageOf(streamError))
          if (!rejectedImages) throw streamError
          side.note = '当前模型不支持看图，这次只按文字回答。'
          target.text = ''
          if (side.timing) side.timing.firstChunkAt = null
          await run(false)
        }
        if (side.stopped) {
          side.stopped = false
          side.status = 'idle'
          side.note = target.text.trim() === '' ? '已停止生成。' : '已停止生成，保留已出现的文字。'
          sideDebug({ stage: 'stopped', chars: target.text.length })
          return
        }
        if (side.status !== 'error') side.status = 'idle'
        if (
          side.status === 'idle'
          && side.escalated !== true
          && side.contextLimit < 30
          && needsMoreContext(target.text)
        ) {
          side.escalated = true
          side.note = '上下文不够，已自动带最近 30 条重答'
          startSideAnswer(agent, flow, side.lastQuestion, { limit: 30, replace: true, escalated: true })
        } else if (side.status === 'idle' && target.text.trim() === '') {
          side.note = '模型这次没有返回文本，可以在下方再问一次。'
          target.text = '（这次没有返回文本，可以再问一次，或直接作答。）'
        }
      } catch (streamError) {
        if (side.stopped) {
          side.stopped = false
          side.status = 'idle'
          side.note = target.text.trim() === '' ? '已停止生成。' : '已停止生成，保留已出现的文字。'
          sideDebug({ stage: 'stopped', chars: target.text.length })
          return
        }
        side.status = 'error'
        const stalledNow = stalled && target.text.trim() === ''
        side.error = stalledNow
          ? `模型 ${Math.round(SIDE_FIRST_CHUNK_TIMEOUT_MS / 1000)} 秒没有任何返回，已中止。再问一次通常就好；如果每次都这样，说明当前模型路由不可用。`
          : streamError?.message ?? String(streamError)
        sideDebug({ stage: 'side-error', stalled: stalledNow, message: side.error })
        if (target.text === '') {
          target.text = stalledNow
            ? '（模型没有返回内容，已中止。可以在下方再问一次。）'
            : '（这次回答中断了，可以再问一次，或直接作答。）'
        }
      } finally {
        clearTimeout(timeout)
        side.abort = null
        if (side.timing) side.timing.finishedAt = Date.now()
      }
    })()
  }

  /**
   * Persist pasted images and hand back LLM-ready references.
   *
   * The browser already downscaled them; what is left is storing the bytes in
   * the attachment service, which is also what keeps them out of the session
   * log (only an opaque reference travels there).
   *
   * @param {Array<{mediaType: string, name: string, dataUrl: string}>} images
   * @returns {{images: Array<{ref: object, dataUrl: string, name: string}>, rejected: Array<{index: number, reason: string}>}}
   */
  const saveSideImages = (images) => {
    const saved = []
    const rejected = []
    if (images.length === 0) return { images: saved, rejected }
    const service = ctx.get('attachments')
    if (!service || typeof service.saveImage !== 'function') {
      return { images: saved, rejected: [{ index: 0, reason: '当前 Harness 版本不支持保存图片。' }] }
    }
    images.forEach((image, index) => {
      try {
        const decoded = decodeDataUrl(image.dataUrl)
        if (!decoded) throw new Error('图片数据无法解码。')
        const ref = service.saveImage({
          data: decoded.bytes,
          mediaType: decoded.mediaType,
          name: image.name || `side-${Date.now()}-${index}.${decoded.mediaType.split('/')[1]}`,
        })
        saved.push({ ref, dataUrl: image.dataUrl, name: image.name })
      } catch (error) {
        rejected.push({ index, reason: messageOf(error) })
      }
    })
    return { images: saved, rejected }
  }

  /**
   * Call the model once, outside any modal, and report what actually happened.
   *
   * The side panel is the only place that calls `llm.stream` on the user's
   * behalf; when it shows nothing, this probe separates "the model is slow"
   * from "the call was rejected", which a screenshot cannot do.
   *
   * @param {object} agent The live agent.
   * @param {object|null} route The session's current `LlmCallConfig`.
   * @param {string} [question] Text to ask; a fixed prompt is used otherwise.
   * @returns {Promise<object>} Timing and the first characters of the answer.
   */
  const probeModel = async (agent, route, question) => {
    const started = Date.now()
    let firstChunkAt = 0
    let text = ''
    const llm = ctx.get('llm')
    if (!llm || typeof llm.stream !== 'function') return { ok: false, ms: 0, error: 'llm service unavailable' }
    if (!route?.provider || !route?.model) return { ok: false, ms: 0, error: 'model route unavailable' }
    const prompt = typeof question === 'string' && question.trim() !== ''
      ? question.trim()
      : '用一句话说明什么是流式回答。'
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 30000)
    try {
      const stream = llm.stream({
        provider: route.provider,
        model: route.model,
        sessionId: sessionOf(agent)?.id,
        purpose: 'requirement-aligner-probe',
        reasoningEffort: SIDE_REASONING_EFFORT,
        maxTokens: 256,
        signal: controller.signal,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
      })
      let finish = null
      for await (const chunk of stream) {
        if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') {
          if (firstChunkAt === 0) firstChunkAt = Date.now()
          text += chunk.text
        } else if (chunk?.type === 'finish') {
          finish = chunk.reason ?? null
        }
      }
      throwFinishFailure(finish)
      return {
        ok: text.trim() !== '',
        ms: Date.now() - started,
        firstChunkMs: firstChunkAt === 0 ? null : firstChunkAt - started,
        chars: text.length,
        text: text.slice(0, 200),
      }
    } catch (error) {
      return {
        ok: false,
        ms: Date.now() - started,
        firstChunkMs: firstChunkAt === 0 ? null : firstChunkAt - started,
        chars: text.length,
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        text: text.slice(0, 200),
      }
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Build one blocking ticket whose promise the tool returns to the model.
   * @param {object} flow Session flow record.
   * @param {object} spec Ticket payload.
   * @param {object} exec Tool execution context.
   * @returns {object}
   */
  const createTicket = (flow, spec, exec) => {
    const callId = String(exec.callId ?? '')
    let resolvePromise
    let rejectPromise
    const promise = new Promise((resolve, reject) => {
      resolvePromise = resolve
      rejectPromise = reject
    })
    let settled = false
    let timer = null

    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
    }

    const onAbort = () => {
      if (settled) return
      settled = true
      clearTimer()
      flow.pending = null
      flow.locked = false
      rejectPromise(new Error('需求对齐被中断（本轮已停止或会话关闭），弹窗已关闭，工具恢复可用。'))
    }

    const finish = (error, value) => {
      if (settled) return
      settled = true
      clearTimer()
      try {
        exec.signal?.removeEventListener?.('abort', onAbort)
      } catch {
        /* an already disposed signal is fine */
      }
      if (error) rejectPromise(error)
      else resolvePromise(value)
    }

    timer = setTimeout(() => {
      if (settled) return
      flow.pending = null
      flow.locked = false
      finish(new Error(`等待用户回答超时（${Math.round(cfg.answerTimeoutMs / 60000)} 分钟），弹窗已关闭，工具恢复可用。`))
    }, cfg.answerTimeoutMs)
    if (typeof timer?.unref === 'function') timer.unref()

    if (exec.signal?.aborted) queueMicrotask(onAbort)
    else exec.signal?.addEventListener?.('abort', onAbort, { once: true })

    return { callId, flow, promise, finish, deliver: null, ...spec }
  }

  /**
   * Switch the session into plan mode.
   *
   * The plan-mode service commits the switch immediately between turns and
   * queues it during an open turn ("applies from the next accepted pre-step").
   * A tool call runs inside a turn, so a plain `set(agent, true)` can stay
   * queued for the rest of that turn — `exit_plan_mode` then rejects with
   * "only available in plan mode". Retry at the idle boundary, where the switch
   * commits, and clear a stale identical intent first because `set(true)` is a
   * no-op (returns `noop`) while one is already queued.
   *
   * @param agent Live agent.
   * @returns {'committed'|'queued'|'cancelled'|'noop'|'unavailable'}
   */
  const enterPlanMode = async (agent) => {
    const planMode = ctx.get('planMode')
    const commit = () => {
      const state = typeof planMode.get === 'function' ? planMode.get(agent) : undefined
      if (state?.active === true) return 'committed'
      if (state?.pending === true) planMode.set(agent, false)
      return planMode.set(agent, true)
    }
    const watchIdle = () => {
      const dispose = ctx.on('agent/status', (payload) => {
        if (payload?.agent !== agent || payload?.status !== 'idle') return
        dispose()
        try {
          commit()
        } catch (error) {
          ctx.logger?.warn?.(`[requirement-aligner] 进入 Plan 模式重试失败：${messageOf(error)}`)
        }
      })
    }
    if (planMode && typeof planMode.set === 'function') {
      const outcome = commit()
      if (outcome === 'queued') watchIdle()
      if (outcome !== 'noop') return outcome
    }
    // Fallback: this plugin's context may not resolve the plan-mode service
    // directly, but the shipped `/plan` command reaches the same controller.
    try {
      const result = await ctx.commands.execute(agent, '/plan', [], new AbortController().signal)
      const text = String(result?.result?.text ?? '')
      if (/entering plan mode/i.test(text)) {
        watchIdle()
        return 'queued'
      }
      if (/plan mode on/i.test(text)) return 'committed'
      return 'unavailable'
    } catch (error) {
      ctx.logger?.warn?.(`[requirement-aligner] 执行 /plan 失败：${messageOf(error)}`)
      return 'unavailable'
    }
  }

  /**
   * Persist the confirmed report and return its absolute path.
   * @param {object} agent Live agent.
   * @param {object} flow Session flow record.
   * @param {object} report Validated report payload.
   * @returns {Promise<string>}
   */
  const saveReport = async (agent, flow, report) => {
    const root = workspaceRoot(agent)
    const absolute = requirementsPath(root, cfg.requirementsFile)
    const markdown = composeReport({
      taskUnderstanding: report.taskUnderstanding,
      constraints: report.constraints,
      acceptanceCriteria: report.acceptanceCriteria,
      changes: report.changes,
      outOfScope: report.outOfScope,
      openRisks: report.openRisks,
      transcript: flow.transcript,
      sessionId: sessionIdOf(agent),
      cwd: root,
      generatedAt: new Date().toISOString(),
      roundCount: flow.transcript.length,
    })
    await fsp.mkdir(path.dirname(absolute), { recursive: true })
    const existing = report.persist === 'append' ? await readExisting(absolute) : ''
    const content = report.persist === 'append' ? mergeReport(existing, markdown) : markdown
    await fsp.writeFile(absolute, `${content}\n`, 'utf8')
    return absolute
  }

  /**
   * Read the current report file; a missing file is an empty history, while any
   * other read failure must abort instead of silently overwriting the user's
   * previous agreement.
   * @param {string} absolute Absolute report path.
   * @returns {Promise<string>}
   */
  const readExisting = async (absolute) => {
    try {
      return await fsp.readFile(absolute, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') return ''
      throw error
    }
  }

  const toolDefinition = defineToolShim({
    name: TOOL_NAME,
    description: TOOL_DESCRIPTION.replace('[minRounds]', String(cfg.minRounds)),
    parameters: PARAMETERS,
    output: {
      schema: OUTPUT_SCHEMA,
      render: (_args, value) => [{
        type: 'text',
        text: typeof value === 'string' ? value : JSON.stringify(value, null, 2),
      }],
      /*
       * `meta` rides the durable tool/result event, so the projection can tell a
       * real answered round from a cancelled or failed one without parsing the
       * rendered content. Without it a cancelled round would advance the
       * "第 N 轮" counter and make the next first question look like round 2.
       */
      presentationMeta: (_args, value) => ({
        counted: Boolean(value) && value.answered === true,
        round: Number.isInteger(value?.round) ? value.round : 0,
      }),
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const agent = exec.agent
      if (!agent) throw new Error('requirement_align 需要在真实会话中由 Agent 调用。')
      const header = sessionOf(agent)?.header
      if (header?.origin === 'subagent' || header?.parentSession) {
        throw new Error('需求对齐只能由主会话发起：子 Agent 没有面向用户的弹窗。')
      }

      const id = sessionIdOf(agent)
      const flow = flowOf(id)
      const action = String(args?.action ?? '')
      if (action === 'ask' && args?.dry_run === true) {
        const route = (() => {
          try {
            return sessionOf(agent)?.requestHeader?.()?.config ?? null
          } catch {
            return null
          }
        })()
        const probe = await probeModel(agent, route, args?.question)
        return {
          uiReady: uiFresh(id),
          uiTtlMs: cfg.uiTtlMs,
          locked: flow.locked,
          sessionId: id,
          planService: Boolean(ctx.get('planMode')),
          planCommand: Boolean(ctx.commands?.find?.(agent, 'plan')),
          llmService: Boolean(ctx.get('llm')),
          modelRoute: route?.provider && route?.model ? `${route.provider}/${route.model}` : null,
          probe,
        }
      }
      if ((action === 'ask' || action === 'report') && !uiFresh(id)) throw new Error(UI_MISSING)

      if (action === 'ask') {
        const check = validateAsk(args, cfg)
        if (!check.ok) throw new Error(check.error)
        if (flow.pending) throw new Error('已有一个待回答的对齐弹窗，请等待用户在弹窗中作答。')
        flow.side = null
        const ticket = createTicket(flow, { kind: 'question', ...check.value }, exec)
        ticket.deliver = (payload) => {
          if (payload.verb === 'cancel') {
            stopSide(flow)
            flow.pending = null
            flow.locked = false
            flow.transcript = []
            flow.report = null
            ticket.finish(null, { cancelled: true, reason: '用户取消了需求对齐' })
            return { kind: 'success', text: '已取消需求对齐，工具已恢复可用。' }
          }
          if (payload.verb === 'question') {
            const text = String(payload.custom || '').trim()
            const incoming = Array.isArray(payload.images) ? payload.images : []
            if (text === '' && incoming.length === 0) return { kind: 'error', text: '问题不能为空（也可以贴一张图）。' }
            if (sideOf(flow).status === 'streaming') {
              return { kind: 'error', text: '上一条回答还在生成，请稍等一下。' }
            }
            const stored = saveSideImages(incoming)
            if (incoming.length > 0 && stored.images.length === 0) {
              return { kind: 'error', text: `图片没存下来：${stored.rejected[0]?.reason ?? '未知原因'}` }
            }
            startSideAnswer(exec.agent, flow, text === '' ? '（见附图）' : text, { images: stored.images })
            const dropped = stored.rejected.length > 0 ? `（${stored.rejected.length} 张图片被丢弃：${stored.rejected[0].reason}）` : ''
            return { kind: 'success', text: `已把问题发给侧栏助手，回答会直接显示在弹窗里。${dropped}` }
          }
          if (payload.verb === 'stop') {
            const side = sideOf(flow)
            if (side.status !== 'streaming') return { kind: 'success', text: '当前没有正在生成的回答。' }
            side.stopped = true
            try {
              side.abort?.abort(new Error('用户停止生成'))
            } catch {
              /* the stream is already settling */
            }
            return { kind: 'success', text: '已停止生成，保留已经出现的文字。' }
          }
          if (payload.verb === 'refine') {
            const side = sideOf(flow)
            if (side.status === 'streaming') {
              return { kind: 'error', text: '上一条回答还在生成，请稍等一下。' }
            }
            if (side.lastQuestion === '') {
              return { kind: 'error', text: '还没有可重答的问题。' }
            }
            if (side.contextLimit >= 30) {
              return { kind: 'error', text: '已经带上了全部上下文，再重问也不会有新内容。' }
            }
            startSideAnswer(exec.agent, flow, side.lastQuestion, { limit: 30, replace: true, escalated: true })
            return { kind: 'success', text: '已带最近 30 条上下文重答，回答会原地更新。' }
          }
          if (payload.verb !== 'select' && payload.verb !== 'custom') {
            return { kind: 'error', text: '该弹窗只接受「选择」或「自定义回答」。' }
          }
          const base = payload.verb === 'custom' ? payload.custom : payload.selected.join('、')
          const answer = payload.verb === 'select' && payload.custom !== ''
            ? `${base}（补充：${payload.custom}）`
            : base
          if (String(answer).trim() === '') return { kind: 'error', text: '回答不能为空。' }
          const round = flow.transcript.length + 1
          flow.transcript.push({
            round,
            question: ticket.question,
            options: ticket.options,
            answer: String(answer).trim(),
            verb: payload.verb,
          })
          flow.pending = null
          stopSide(flow)
          ticket.finish(null, { answered: true, round, question: ticket.question, answer: String(answer).trim() })
          return { kind: 'success', text: `第 ${round} 轮回答已提交。` }
        }
        flow.pending = ticket
        flow.locked = true
        return ticket.promise
      }

      if (action === 'report') {
        const check = validateReport(args)
        if (!check.ok) throw new Error(check.error)
        const remaining = roundsRemaining(flow.transcript.length, cfg.minRounds)
        if (remaining > 0) {
          throw new Error(
            `还差 ${remaining} 轮追问才能提交报告（要求至少 ${cfg.minRounds} 轮，已完成 ${flow.transcript.length} 轮）。`
            + '请继续用 action:"ask" 追问，每轮只问 1 个关键问题。',
          )
        }
        if (flow.pending) throw new Error('已有一个待回答的对齐弹窗，请等待用户在弹窗中作答。')
        flow.side = null
        const ticket = createTicket(flow, { kind: 'report', report: check.value }, exec)
        ticket.deliver = async (payload) => {
          if (payload.verb === 'confirm') {
            let absolute
            try {
              absolute = await saveReport(agent, flow, check.value)
            } catch (error) {
              return {
                kind: 'error',
                text: `保存需求对齐报告失败：${messageOf(error)}。工具仍保持锁定，修复后可再次点击「确认开工」。`,
              }
            }
            flow.pending = null
            flow.locked = false
            flow.report = check.value
            stopSide(flow)
            const rounds = flow.transcript.length
            flow.transcript = []
            let planOutcome = 'unavailable'
            try {
              planOutcome = await enterPlanMode(agent)
            } catch (error) {
              ctx.logger?.warn?.(`[requirement-aligner] 切换到 Plan 模式失败：${messageOf(error)}`)
            }
            ticket.finish(null, {
              saved: true,
              path: absolute,
              rounds,
              planMode: planOutcome,
              next: planOutcome === 'queued'
                ? 'Plan 模式已排队，将在本回合结束后自动生效：本回合内不要调用 exit_plan_mode（此时会报“only available in plan mode”）；请在回复里告知用户“确认开工完成、Plan 模式下一回合生效”，用户下一条消息即可开始按该报告出方案。'
                : planOutcome === 'committed'
                  ? '已进入 Harness 原生 Plan 模式：请基于该报告用 exit_plan_mode 提交实施方案，不要直接开始改动。'
                  : '报告已保存，但 Plan 模式切换未生效（planMode 服务与 /plan 命令都不可用）：请让用户手动执行 /plan，或直接基于报告开始工作。',
            })
            return { kind: 'success', text: `${SAVED_PREFIX}${absolute}` }
          }
          if (payload.verb === 'revise') {
            stopSide(flow)
            flow.pending = null
            ticket.finish(null, {
              saved: false,
              action: 'revise',
              note: payload.custom,
              next: '用户要求继续补充：请继续用 action:"ask" 追问，补齐后再提交报告。',
            })
            return { kind: 'success', text: '已记录补充意见，请继续追问。' }
          }
          if (payload.verb === 'cancel') {
            stopSide(flow)
            flow.pending = null
            flow.locked = false
            flow.transcript = []
            flow.report = null
            ticket.finish(null, {
              saved: false,
              action: 'cancel',
              next: '用户取消了需求对齐，工具恢复可用；仍不要自行猜测需求。',
            })
            return { kind: 'success', text: '已取消需求对齐，工具已恢复可用。' }
          }
          return { kind: 'error', text: '未知操作。' }
        }
        flow.pending = ticket
        flow.locked = true
        return ticket.promise
      }

      throw new Error('action 必须是 "ask" 或 "report"。')
    },
  })

  disposers.push(ctx.tools.register(toolDefinition))

  disposers.push(ctx.commands.register({
    name: ANSWER_COMMAND,
    description: '需求对齐弹窗回传答案（仅供 dsh-requirement-aligner 的弹窗调用）。',
    recordInput: false,
    async handler(invocation) {
      const flow = flows.get(sessionIdOf(invocation.agent))
      const parsed = parseAnswerLine(invocation.rawInput)
      if (!parsed.ok) return { kind: 'error', text: parsed.error }
      const payload = parsed.value
      const ticket = flow?.pending
      sideDebug({ stage: 'answer-cmd', verb: payload.verb, callId: payload.callId, hasFlow: Boolean(flow), hasTicket: Boolean(ticket) })
      if (!ticket || ticket.callId !== payload.callId) {
        return { kind: 'error', text: '该弹窗已失效（可能已超时或已完成），请让 AI 重新发起需求对齐。' }
      }
      return ticket.deliver(payload)
    },
  }))

  disposers.push(ctx.commands.register({
    name: READY_COMMAND,
    description: '需求对齐弹窗握手（仅供 dsh-requirement-aligner 的弹窗在挂载时调用）。',
    recordInput: false,
    handler(invocation) {
      uiReady.set(sessionIdOf(invocation.agent), Date.now())
      return { kind: 'success', text: 'ready' }
    },
  }))

  disposers.push(ctx.commands.register({
    name: STATUS_COMMAND,
    description: '需求对齐闸门自检：返回当前会话的对齐状态与 Plan 模式状态（排障用）。',
    recordInput: false,
    handler(invocation) {
      const agent = invocation.agent
      const id = sessionIdOf(agent)
      const flow = flows.get(id)
      const planMode = ctx.get('planMode')
      let plan
      try {
        plan = planMode && typeof planMode.get === 'function' ? planMode.get(agent) : 'unavailable'
      } catch (error) {
        plan = `error: ${messageOf(error)}`
      }
      return {
        kind: 'success',
        text: JSON.stringify({
          uiReady: uiFresh(id),
          locked: flow?.locked ?? false,
          pending: flow?.pending?.kind ?? null,
          rounds: flow?.transcript.length ?? 0,
          confirmed: Boolean(flow?.report),
          plan,
        }),
      }
    },
  }))

  disposers.push(ctx.commands.register({
    name: SIDE_STATE_COMMAND,
    description: '需求对齐弹窗侧栏轮询：返回侧栏问答的实时状态（仅供 dsh-requirement-aligner 的弹窗调用）。',
    recordInput: false,
    handler(invocation) {
      const flow = flows.get(sessionIdOf(invocation.agent))
      const status = flow ? sideOf(flow).status : null
      const chars = flow ? sideOf(flow).messages.reduce((sum, message) => sum + message.text.length, 0) : 0
      const previous = lastPollSnapshot
      statePollCount += 1
      if (statePollCount <= 3 || !previous || previous.status !== status || previous.chars !== chars || statePollCount % 40 === 0) {
        lastPollSnapshot = { status, chars }
        sideDebug({
          stage: 'state-poll',
          n: statePollCount,
          hasFlow: Boolean(flow),
          status,
          chars,
          delta: previous ? chars - previous.chars : chars,
        })
      }
      if (!flow) return { kind: 'error', text: '当前会话没有进行中的需求对齐。' }
      return { kind: 'success', text: JSON.stringify(sideSnapshot(flow)) }
    },
  }))

  const projectionHandle = await ctx.sessionProjections.register({
    key: PROJECTION_KEY,
    stateVersion: 1,
    stateSchema: PASSTHROUGH_SCHEMA,
    init: () => initialState(),
    apply: foldProjection,
    wire: {
      viewSchema: PASSTHROUGH_SCHEMA,
      view: (state) => ({ pending: state.pending, confirmed: state.confirmed, answered: state.answered }),
    },
  })
  if (projectionHandle && typeof projectionHandle.dispose === 'function') disposers.push(() => projectionHandle.dispose())

  try {
    const disposeSection = ctx.systemPrompt.section({
      name: 'requirement-aligner:policy',
      order: 900,
      text: POLICY,
    })
    if (typeof disposeSection === 'function') disposers.push(disposeSection)
  } catch (error) {
    ctx.logger?.warn?.(`[requirement-aligner] 系统提示词段落注册失败：${messageOf(error)}`)
  }

  const guardDisposers = []
  const installGuard = (agent) => {
    if (!agent || guarded.has(agent)) return
    guarded.add(agent)
    try {
      const dispose = agent.ctx.tools.guard((execution) => {
        const flow = flows.get(sessionIdOf(agent))
        // No live ticket means no modal is waiting: fail open so a stale guard
        // can never leave every write tool blocked until the window restarts.
        if (!flow?.locked || !flow.pending) return undefined
        if (isReadOnlyTool(execution?.name, cfg)) return undefined
        return `需求对齐进行中：工具「${execution?.name}」已被只读隔离封锁。`
          + '弹窗未确认前禁止写文件与执行命令（仅允许读取、搜索与提问）；用户点击「确认开工」后自动解除。'
      })
      guardDisposers.push(dispose)
    } catch (error) {
      guarded.delete(agent)
      ctx.logger?.warn?.(`[requirement-aligner] 只读隔离安装失败：${messageOf(error)}`)
    }
  }

  // Guards live on `agent.ctx`, which outlives this plugin instance; without
  // this teardown a reload would stack one stale guard per load.
  ctx.effect(() => () => {
    for (const dispose of guardDisposers.splice(0)) {
      try {
        dispose()
      } catch {
        /* already disposed */
      }
    }
  })

  ctx.on('agent/created', ({ agent }) => {
    installGuard(agent)
  })

  try {
    const agents = ctx.get('agents')
    if (agents && typeof agents.list === 'function') {
      for (const agent of agents.list()) installGuard(agent)
    }
  } catch (error) {
    ctx.logger?.warn?.(`[requirement-aligner] 读取现存 Agent 失败：${messageOf(error)}`)
  }
}
