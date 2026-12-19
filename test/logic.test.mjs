/**
 * Unit tests for the pure half of `dsh-requirement-aligner`.
 *
 * Run with: node --test test/
 *
 * @module dsh-requirement-aligner/test/logic
 */

import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'

import {
  ANSWER_COMMAND,
  DEFAULT_READ_ONLY_TOOLS,
  MIN_ROUNDS,
  PROJECTION_KEY,
  READY_COMMAND,
  SAVED_PREFIX,
  SIDE_STATE_COMMAND,
  STATUS_COMMAND,
  TOOL_NAME,
  buildSidePrompt,
  composeReport,
  compileSchemaNode,
  decodeDataUrl,
  digestMessages,
  foldProjection,
  initialState,
  isReadOnlyTool,
  normalizeImages,
  normalizeOptions,
  parameterJsonSchema,
  parseAnswerLine,
  requirementsPath,
  mergeReport,
  needsMoreContext,
  roundsRemaining,
  throwFinishFailure,
  validateAsk,
  validateReport,
} from '../src/logic.js'

const ASK_ARGS = {
  action: 'ask',
  understanding: '用户要一个需求对齐插件，在不确定时弹窗追问。',
  blind_spots: ['报告保存路径是否可配置', '追问轮数下限'],
  question: '报告应该保存到什么位置？',
  options: [
    { label: '.dsh/requirements.md', description: '与 DSH 其他配置放一起' },
    { label: 'docs/requirements.md', description: '放进项目文档目录' },
  ],
}

const REPORT_ARGS = {
  action: 'report',
  report: {
    task_understanding: '做一个需求对齐插件，含居中弹窗与只读隔离。',
    constraints: ['弹窗必须居中且不可跳过', '确认后才解除只读'],
    acceptance_criteria: ['AI 不确定时会弹窗', '确认后写入 .dsh/requirements.md'],
    changes: [],
    out_of_scope: ['不改动 Harness 自带提问 UI'],
    open_risks: ['工具名白名单依赖部署环境'],
  },
}

/** Build a minimal session event. */
function event(type, data) {
  return { type, seq: 7, data }
}

test('constants stay coherent', () => {
  assert.equal(TOOL_NAME, 'requirement_align')
  assert.equal(ANSWER_COMMAND, 'requirement-align-answer')
  assert.equal(STATUS_COMMAND, 'requirement-align-status')
  assert.equal(SIDE_STATE_COMMAND, 'requirement-align-side-state')
  assert.equal(READY_COMMAND, 'requirement-align-ready')
  assert.notEqual(READY_COMMAND, ANSWER_COMMAND)
  assert.equal(PROJECTION_KEY, 'requirement-align')
  assert.equal(SAVED_PREFIX, 'REQALIGN_SAVED:')
  assert.equal(MIN_ROUNDS, 3)
  assert.ok(DEFAULT_READ_ONLY_TOOLS.includes('ops_inspect_local_file'))
  assert.ok(!DEFAULT_READ_ONLY_TOOLS.includes('ops_write_file'))
})

test('initialState is empty and round-trip safe', () => {
  const state = initialState()
  assert.deepEqual(state, { pending: null, confirmed: null, answered: 0, commandIds: [] })
  assert.notEqual(initialState(), initialState())
})

test('normalizeOptions trims, drops blanks, stops at max', () => {
  const options = normalizeOptions([
    { label: '  A  ', description: ' first ' },
    { label: '' },
    null,
    'B',
    { label: 'C' },
    { label: 'D' },
  ])
  assert.deepEqual(options, [
    { label: 'A', description: 'first' },
    { label: 'C', description: '' },
    { label: 'D', description: '' },
  ])
  assert.deepEqual(normalizeOptions('not-an-array'), [])
})

test('validateAsk accepts a well-formed round', () => {
  const result = validateAsk(ASK_ARGS)
  assert.equal(result.ok, true)
  assert.equal(result.value.question, ASK_ARGS.question)
  assert.deepEqual(result.value.blindSpots, ASK_ARGS.blind_spots)
  assert.equal(result.value.options.length, 2)
  assert.equal(result.value.allowCustom, true)
})

test('validateAsk rejects each missing piece', () => {
  assert.equal(validateAsk({ ...ASK_ARGS, understanding: '   ' }).ok, false)
  assert.equal(validateAsk({ ...ASK_ARGS, blind_spots: [] }).ok, false)
  assert.equal(validateAsk({ ...ASK_ARGS, question: '' }).ok, false)
  assert.equal(validateAsk({ ...ASK_ARGS, options: [{ label: 'only one' }] }).ok, false)
  assert.match(validateAsk({ ...ASK_ARGS, understanding: ' ' }).error, /understanding/u)
  assert.match(validateAsk({ ...ASK_ARGS, options: [] }).error, /options/u)
})

test('validateAsk honors allow_custom=false', () => {
  const result = validateAsk({ ...ASK_ARGS, allow_custom: false })
  assert.equal(result.ok, true)
  assert.equal(result.value.allowCustom, false)
})

test('validateReport accepts a full report and normalizes lists', () => {
  const result = validateReport(REPORT_ARGS)
  assert.equal(result.ok, true)
  assert.deepEqual(result.value.acceptanceCriteria, REPORT_ARGS.report.acceptance_criteria)
  assert.deepEqual(result.value.openRisks, REPORT_ARGS.report.open_risks)
})

test('validateReport rejects missing required fields', () => {
  assert.equal(validateReport({ report: null }).ok, false)
  assert.equal(validateReport({ report: { acceptance_criteria: ['x'] } }).ok, false)
  assert.equal(validateReport({ report: { task_understanding: 'x' } }).ok, false)
  assert.match(validateReport({ report: {} }).error, /task_understanding/u)
})

test('parseAnswerLine round-trips a confirm payload', () => {
  const payload = { callId: 'call-1', verb: 'confirm', selected: [], custom: '' }
  const parsed = parseAnswerLine(JSON.stringify(payload))
  assert.equal(parsed.ok, true)
  assert.deepEqual(parsed.value, {
    callId: 'call-1',
    verb: 'confirm',
    selected: [],
    custom: '',
    images: [],
    rejectedImages: [],
  })
})

test('parseAnswerLine keeps a valid pasted image and drops unsupported ones', () => {
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
  const parsed = parseAnswerLine(JSON.stringify({
    callId: 'c',
    verb: 'question',
    custom: '这张图里的按钮是什么？',
    images: [
      { name: 'shot.png', dataUrl: png },
      { name: 'bad.svg', dataUrl: 'data:image/svg+xml;base64,PHN2Zy8+' },
    ],
  }))
  assert.equal(parsed.ok, true)
  assert.equal(parsed.value.images.length, 1)
  assert.equal(parsed.value.images[0].mediaType, 'image/png')
  assert.equal(parsed.value.images[0].name, 'shot.png')
  assert.equal(parsed.value.rejectedImages.length, 1)
  assert.match(parsed.value.rejectedImages[0].reason, /data URL|受支持/u)
})

test('normalizeImages caps the count and the payload size', () => {
  const tiny = 'data:image/png;base64,iVBORw0KGgo='
  const many = normalizeImages([
    { dataUrl: tiny },
    { dataUrl: tiny },
    { dataUrl: tiny },
    { dataUrl: tiny },
  ])
  assert.equal(many.images.length, 3)
  assert.equal(many.rejected.length, 1)
  assert.match(many.rejected[0].reason, /最多/u)

  const heavy = normalizeImages([{ dataUrl: `data:image/jpeg;base64,${'A'.repeat(4000)}` }], { maxBytes: 1000 })
  assert.equal(heavy.images.length, 0)
  assert.match(heavy.rejected[0].reason, /MB|MB。/u)

  assert.deepEqual(normalizeImages(undefined), { images: [], rejected: [] })
  assert.deepEqual(normalizeImages([null]), { images: [], rejected: [{ index: 0, reason: '图片项必须是对象。' }] })
})

test('decodeDataUrl turns an accepted data URL into bytes', () => {
  const decoded = decodeDataUrl('data:image/webp;base64,aGVsbG8=')
  assert.equal(decoded.mediaType, 'image/webp')
  assert.deepEqual(Array.from(decoded.bytes), [104, 101, 108, 108, 111])
  assert.equal(decodeDataUrl('data:text/plain;base64,aGVsbG8='), null)
  assert.equal(decodeDataUrl('not a data url'), null)
})

test('parseAnswerLine defaults verb and keeps custom text', () => {
  const parsed = parseAnswerLine(JSON.stringify({ callId: 'c', custom: '  我要自定义  ' }))
  assert.equal(parsed.ok, true)
  assert.equal(parsed.value.verb, 'select')
  assert.equal(parsed.value.custom, '我要自定义')
})

test('parseAnswerLine rejects malformed payloads', () => {
  assert.equal(parseAnswerLine('').ok, false)
  assert.equal(parseAnswerLine('{not json').ok, false)
  assert.equal(parseAnswerLine('null').ok, false)
  assert.equal(parseAnswerLine(JSON.stringify({ verb: 'select' })).ok, false)
  assert.equal(parseAnswerLine(JSON.stringify({ callId: 'c', verb: 'explode' })).ok, false)
})

test('isReadOnlyTool allows readers and blocks writers', () => {
  for (const name of ['ops_inspect_local_file', 'ops_grep', 'ops_glob', 'read_image', 'ask_user_question', 'requirement_align']) {
    assert.equal(isReadOnlyTool(name), true, `${name} should be allowed`)
  }
  for (const name of ['ops_write_file', 'ops_edit_file', 'ops_bash', 'ops_remove', 'write', 'edit', 'bash', 'job_kill', 'todo_write']) {
    assert.equal(isReadOnlyTool(name), false, `${name} should be blocked`)
  }
  assert.equal(isReadOnlyTool(''), false)
  assert.equal(isReadOnlyTool('search_docs'), true)
  assert.equal(isReadOnlyTool('nope_tool'), false)
})

test('isReadOnlyTool honors custom config', () => {
  const cfg = { allowedTools: ['only_this'], allowedPrefixes: ['read_'] }
  assert.equal(isReadOnlyTool('only_this', cfg), true)
  assert.equal(isReadOnlyTool('read_anything', cfg), true)
  assert.equal(isReadOnlyTool('ops_grep', cfg), false)
})

test('isReadOnlyTool covers the read/search tools exposed by DSH 0.3', () => {
  for (const name of ['read', 'glob', 'grep', 'read_image', 'web_search', 'web_fetch', 'ask_user_question', 'cordis_inspect', 'skill', 'job_list', 'job_output', 'schedule_list', 'schedule_view', 'load_workspace_dependencies']) {
    assert.equal(isReadOnlyTool(name), true, `${name} should stay usable while the modal is open`)
  }
  for (const name of ['write', 'edit', 'apply_patch', 'pwsh', 'cua_run_code', 'plugin_manager', 'subagent', 'workflow', 'schedule_create', 'schedule_edit', 'create_goal', 'update_goal', 'present', 'job_kill']) {
    assert.equal(isReadOnlyTool(name), false, `${name} should be blocked while the modal is open`)
  }
})

test('roundsRemaining never goes negative', () => {
  assert.equal(roundsRemaining(0), 3)
  assert.equal(roundsRemaining(2), 1)
  assert.equal(roundsRemaining(3), 0)
  assert.equal(roundsRemaining(99), 0)
  assert.equal(roundsRemaining(Number.NaN), 3)
})

test('requirementsPath joins under the workspace root', () => {
  assert.equal(requirementsPath('/repo'), path.join('/repo', '.dsh/requirements.md'))
  assert.equal(requirementsPath('/repo', '/abs/requirements.md'), path.join('/repo', 'abs/requirements.md'))
  assert.equal(requirementsPath('/repo', 'docs/req.md'), path.join('/repo', 'docs/req.md'))
})

test('validateReport normalizes persist and defaults to overwrite', () => {
  assert.equal(validateReport(REPORT_ARGS).value.persist, 'overwrite')
  assert.equal(validateReport({ ...REPORT_ARGS, persist: 'append' }).value.persist, 'append')
  assert.equal(validateReport({ ...REPORT_ARGS, persist: 'nonsense' }).value.persist, 'overwrite')
})

test('mergeReport appends after existing content', () => {
  assert.equal(mergeReport('', '# A'), '# A')
  assert.equal(mergeReport('   \n', '# A'), '# A')
  assert.equal(mergeReport('# old\n', '# new'), '# old\n\n---\n\n# new')
})

test('mergeReport preserves a leading BOM', () => {
  assert.equal(mergeReport('\uFEFF# old', '# new'), '\uFEFF# old\n\n---\n\n# new')
})

test('parameterJsonSchema compiles the compact spec into raw JSON Schema', () => {
  const spec = {
    action: { type: 'string', required: true, enum: ['ask', 'report'], description: 'which one' },
    options: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: true,
        properties: {
          label: { type: 'string', required: true },
          description: { type: 'string' },
        },
      },
    },
    report: {
      type: 'object',
      additionalProperties: true,
      properties: { task_understanding: { type: 'string', required: true } },
    },
    flag: { type: 'boolean' },
  }
  const schema = parameterJsonSchema(spec)
  assert.equal(schema.type, 'object')
  assert.deepEqual(schema.required, ['action'])
  assert.deepEqual(schema.properties.action, { type: 'string', enum: ['ask', 'report'], description: 'which one' })
  assert.deepEqual(schema.properties.flag, { type: 'boolean' })
  assert.deepEqual(schema.properties.options.items, {
    type: 'object',
    additionalProperties: true,
    properties: { label: { type: 'string' }, description: { type: 'string' } },
    required: ['label'],
  })
  assert.deepEqual(schema.properties.report, {
    type: 'object',
    additionalProperties: true,
    properties: { task_understanding: { type: 'string' } },
    required: ['task_understanding'],
  })
  assert.ok(!JSON.stringify(schema).includes('"required":true'))
})

test('compileSchemaNode leaves scalars untouched', () => {
  assert.equal(compileSchemaNode('x'), 'x')
  assert.equal(compileSchemaNode(null), null)
  assert.deepEqual(compileSchemaNode({ type: 'string' }), { type: 'string' })
  assert.deepEqual(parameterJsonSchema({}), { type: 'object', properties: {} })
})

test('composeReport renders every section and the transcript', () => {
  const text = composeReport({
    taskUnderstanding: '做一个插件',
    constraints: ['约束一'],
    acceptanceCriteria: ['可验收'],
    changes: ['中途变更'],
    outOfScope: ['范围外'],
    openRisks: ['风险'],
    transcript: [{ question: '问什么', options: [{ label: '甲' }], answer: '乙' }],
    sessionId: 'sess-1',
    cwd: '/repo',
    generatedAt: '2026-12-02T15:00:00.000Z',
  })
  assert.match(text, /^# 需求对齐报告/mu)
  assert.match(text, /## 任务理解/u)
  assert.match(text, /- \[ \] 可验收/u)
  assert.match(text, /### 第 1 轮/u)
  assert.match(text, /用户回答：乙/u)
  assert.match(text, /sess-1/u)
  assert.match(text, /2026-12-02T15:00:00.000Z/u)
  assert.ok(!text.includes('undefined'))
})

test('composeReport fills empty sections', () => {
  const text = composeReport({ taskUnderstanding: 'x', acceptanceCriteria: ['y'] })
  assert.match(text, /（用户未提出额外约束）/u)
  assert.match(text, /（无中途变更）/u)
  assert.match(text, /（本轮对齐未记录问答）/u)
})

test('foldProjection records a pending question', () => {
  const state = initialState()
  const next = foldProjection(state, event('tool/call', {
    callId: 'call-1',
    name: TOOL_NAME,
    arguments: JSON.stringify(ASK_ARGS),
  }))
  assert.notEqual(next, state)
  assert.equal(next.pending.callId, 'call-1')
  assert.equal(next.pending.phase, 'question')
  assert.equal(next.pending.round, 1)
  assert.equal(next.pending.options.length, 2)
  assert.equal(next.pending.allowCustom, true)
})

test('foldProjection records a pending report', () => {
  const next = foldProjection(initialState(), event('tool/call', {
    callId: 'call-2',
    name: TOOL_NAME,
    arguments: JSON.stringify(REPORT_ARGS),
  }))
  assert.equal(next.pending.phase, 'report')
  assert.deepEqual(next.pending.report.acceptanceCriteria, REPORT_ARGS.report.acceptance_criteria)
})

test('foldProjection ignores unrelated events by identity', () => {
  const state = { ...initialState(), answered: 1 }
  for (const ignored of [
    event('tool/call', { callId: 'c', name: 'ops_bash', arguments: '{}' }),
    event('tool/call', { callId: 'c', name: TOOL_NAME, arguments: '{broken' }),
    event('tool/call', { callId: 'c', name: TOOL_NAME, arguments: 'null' }),
    event('tool/call', { callId: 'c', name: TOOL_NAME, arguments: JSON.stringify({ action: 'other' }) }),
    event('user/message', {}),
    event('command/done', { commandId: 'unknown', kind: 'success', text: 'x' }),
  ]) {
    assert.equal(foldProjection(state, ignored), state)
  }
})

test('foldProjection clears pending and counts a completed round', () => {
  const asked = foldProjection(initialState(), event('tool/call', {
    callId: 'call-1',
    name: TOOL_NAME,
    arguments: JSON.stringify(ASK_ARGS),
  }))
  const settled = foldProjection(asked, event('tool/result', {
    message: { toolCallId: 'call-1' },
  }))
  assert.equal(settled.pending, null)
  assert.equal(settled.answered, 1)
})

test('foldProjection does not count failed or report results', () => {
  const asked = foldProjection(initialState(), event('tool/call', {
    callId: 'call-1',
    name: TOOL_NAME,
    arguments: JSON.stringify(ASK_ARGS),
  }))
  const failed = foldProjection(asked, event('tool/result', {
    message: { toolCallId: 'call-1', isError: true },
  }))
  assert.equal(failed.answered, 0)
  assert.equal(failed.pending, null)

  const reported = foldProjection(initialState(), event('tool/call', {
    callId: 'call-3',
    name: TOOL_NAME,
    arguments: JSON.stringify(REPORT_ARGS),
  }))
  const done = foldProjection(reported, event('tool/result', { message: { toolCallId: 'call-3' } }))
  assert.equal(done.answered, 0)
  assert.equal(done.pending, null)
})

test('foldProjection honors the tool meta when counting a round', () => {
  const asked = foldProjection(initialState(), event('tool/call', {
    callId: 'call-1',
    name: TOOL_NAME,
    arguments: JSON.stringify(ASK_ARGS),
  }))
  const cancelled = foldProjection(asked, event('tool/result', {
    message: { toolCallId: 'call-1' },
    meta: { counted: false, round: 1 },
  }))
  assert.equal(cancelled.pending, null)
  assert.equal(cancelled.answered, 0)

  const answered = foldProjection(asked, event('tool/result', {
    message: { toolCallId: 'call-1' },
    meta: { counted: true, round: 1 },
  }))
  assert.equal(answered.answered, 1)
})

test('foldProjection ignores results for a different call', () => {
  const asked = foldProjection(initialState(), event('tool/call', {
    callId: 'call-1',
    name: TOOL_NAME,
    arguments: JSON.stringify(ASK_ARGS),
  }))
  assert.equal(foldProjection(asked, event('tool/result', { message: { toolCallId: 'call-9' } })), asked)
  assert.equal(foldProjection(asked, event('tool/result', {})), asked)
})

test('foldProjection records confirmation from the answer command', () => {
  const run = foldProjection(initialState(), event('command/run', { commandId: 'cmd-1', name: ANSWER_COMMAND }))
  assert.deepEqual(run.commandIds, ['cmd-1'])
  const saved = foldProjection(run, event('command/done', {
    commandId: 'cmd-1',
    kind: 'success',
    text: `${SAVED_PREFIX} /repo/.dsh/requirements.md`,
  }))
  assert.deepEqual(saved.confirmed, { path: '/repo/.dsh/requirements.md', seq: 7 })
})

test('foldProjection drops stale command ids and keeps only the last eight', () => {
  let state = initialState()
  for (let index = 0; index < 12; index += 1) {
    state = foldProjection(state, event('command/run', { commandId: `cmd-${index}`, name: ANSWER_COMMAND }))
  }
  assert.equal(state.commandIds.length, 8)
  assert.equal(state.commandIds[0], 'cmd-4')
  const stale = foldProjection(state, event('command/done', { commandId: 'cmd-0', kind: 'success', text: SAVED_PREFIX }))
  assert.equal(stale, state)
  assert.equal(stale.confirmed, null)
})

test('foldProjection ignores failed or unmarked command results', () => {
  const run = foldProjection(initialState(), event('command/run', { commandId: 'cmd-1', name: ANSWER_COMMAND }))
  assert.equal(foldProjection(run, event('command/done', { commandId: 'cmd-1', kind: 'error', text: 'boom' })), run)
  assert.equal(foldProjection(run, event('command/done', { commandId: 'cmd-1', kind: 'success', text: '已记录' })), run)
  const emptyPath = foldProjection(run, event('command/done', { commandId: 'cmd-1', kind: 'success', text: SAVED_PREFIX }))
  assert.equal(emptyPath, run)
})

test('validateAsk carries multi_select and defaults to single choice', () => {
  const base = {
    understanding: '理解',
    blind_spots: ['盲区'],
    question: '问题',
    options: [{ label: '甲' }, { label: '乙' }],
  }
  const single = validateAsk(base)
  assert.equal(single.ok, true)
  assert.equal(single.value.multiSelect, false)
  const multi = validateAsk({ ...base, multi_select: true })
  assert.equal(multi.ok, true)
  assert.equal(multi.value.multiSelect, true)
})

test('parseAnswerLine accepts the ask-the-model verb and rejects unknown ones', () => {
  const parsed = parseAnswerLine(JSON.stringify({ callId: 'c1', verb: 'question', custom: '这是什么意思？' }))
  assert.equal(parsed.ok, true)
  assert.equal(parsed.value.verb, 'question')
  assert.equal(parsed.value.custom, '这是什么意思？')
  const refine = parseAnswerLine(JSON.stringify({ callId: 'c1', verb: 'refine' }))
  assert.equal(refine.ok, true)
  assert.equal(refine.value.verb, 'refine')
  const stop = parseAnswerLine(JSON.stringify({ callId: 'c1', verb: 'stop' }))
  assert.equal(stop.ok, true)
  assert.equal(stop.value.verb, 'stop')
  const bad = parseAnswerLine(JSON.stringify({ callId: 'c1', verb: 'execute-shell' }))
  assert.equal(bad.ok, false)
})

test('needsMoreContext only fires on answers that admit missing context', () => {
  assert.equal(needsMoreContext('这个问题的答案取决于你之前说的范围，信息不足。'), true)
  assert.equal(needsMoreContext('我不知道你之前指的是哪个文件。'), true)
  assert.equal(needsMoreContext('需要更多上下文才能判断。'), true)
  assert.equal(needsMoreContext('「范围边界」指的是这次改动允许碰哪些文件。'), false)
  assert.equal(needsMoreContext(''), false)
  assert.equal(needsMoreContext(undefined), false)
})

test('digestMessages renders recent user and assistant text, newest last', () => {
  const events = [
    { type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '帮我把插件改成多选' }] } },
    { type: 'tool/call', data: { name: 'ops_bash' } },
    { type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: '好，我正在改。' }] } } },
    { type: 'tool/result', data: { callId: 'x' } },
    { type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '等等，先别动文件' }] } },
  ]
  const digest = digestMessages(events)
  const lines = digest.split('\n')
  assert.equal(lines.length, 3)
  assert.match(lines[0], /^- 用户：帮我把插件改成多选/u)
  assert.match(lines[1], /^- AI：好，我正在改。/u)
  assert.match(lines[2], /^- 用户：等等，先别动文件/u)
})

test('digestMessages skips empty messages, honours the limit and truncates long text', () => {
  const long = 'x'.repeat(900)
  const events = [
    { type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '第一条' }] } },
    { type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'reasoning', text: '思考' }] } } },
    { type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: long }] } },
  ]
  assert.equal(digestMessages(events, 1), `- 用户：${`${long.slice(0, 600)}…`}`)
  assert.equal(digestMessages([]), '')
  assert.equal(digestMessages(undefined), '')
})

test('throwFinishFailure re-throws a terminal error finish chunk with its code and status', () => {
  assert.throws(
    () => throwFinishFailure({ kind: 'error', failure: { code: 'AUTH', message: 'no API key', status: 401 } }),
    /模型调用失败 \[AUTH\]（HTTP 401）：no API key/u,
  )
  assert.throws(() => throwFinishFailure({ kind: 'aborted', failure: { code: 'ABORTED', message: 'aborted' } }), /模型调用被中断/u)
  assert.throws(() => throwFinishFailure({ kind: 'error' }), /未知原因/u)
})

test('throwFinishFailure ignores successful, tool-call, max-token and absent finishes', () => {
  for (const reason of [null, undefined, {}, { kind: 'stop' }, { kind: 'tool-calls' }, { kind: 'max-tokens' }, 'stop']) {
    assert.doesNotThrow(() => throwFinishFailure(reason))
  }
})

test('buildSidePrompt puts the question first and demotes the modal to reference', () => {
  const prompt = buildSidePrompt({
    question: '什么是流式回答',
    pending: {
      question: '重启后验证：请展开「问 AI」',
      understanding: '用户要验证诊断日志',
      blindSpots: ['无法自动操作界面'],
      options: [{ label: '侧栏出字了' }, { label: '侧栏还是卡着' }],
    },
    context: '- 用户：继续测试\n- AI：我来跑一遍',
    history: '用户：之前那个问题\nAI：之前那个回答',
  })
  const lines = prompt.split('\n')
  assert.equal(lines[0], '用户此刻的问题：什么是流式回答')
  assert.ok(prompt.indexOf('什么是流式回答') < prompt.indexOf('弹窗当前的问题'))
  assert.ok(prompt.indexOf('弹窗当前的问题') < prompt.indexOf('这段对话最近的往来'))
  assert.match(prompt, /只在问题与它相关时才使用/u)
  assert.match(prompt, /可选项：侧栏出字了 \/ 侧栏还是卡着/u)
  assert.match(prompt, /此前侧栏问答：/u)
})

test('buildSidePrompt omits the modal block for a plain question and tolerates missing parts', () => {
  const prompt = buildSidePrompt({ question: '  什么是流式回答  ' })
  assert.equal(prompt, '用户此刻的问题：什么是流式回答')
  const noOptions = buildSidePrompt({ question: 'q', pending: { question: 'p', options: [] } })
  assert.doesNotMatch(noOptions, /可选项/u)
  assert.match(noOptions, /弹窗当前的问题：p/u)
  assert.equal(buildSidePrompt({}), '用户此刻的问题：')
})
