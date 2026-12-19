import { test } from 'node:test'
import assert from 'node:assert/strict'
import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { apply } from '../src/index.js'

const waitFor = async (check, timeoutMs = 1500) => {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('timed out waiting for the host state')
}

test('host flow uses the DSH 0.3 async session and attachment APIs', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'reqalign-host-'))
  const registeredCommands = new Map()
  const registeredTools = []
  const projectionDefs = []
  const promptSections = []
  const guards = []
  const cleanups = []
  const llmCalls = []
  const imageSaves = []
  const warnings = []

  const sessionId = 'session-host-test'
  const conversation = [
    { type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '请帮我实现导出' }] } },
    { type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: '好的，我来导出' }] } } },
  ]
  const session = {
    id: sessionId,
    header: { cwd: root },
    requestHeader: () => ({ config: { provider: 'fake-provider', model: 'fake-model' } }),
    readEvents: async () => conversation,
  }
  const agent = {
    id: sessionId,
    session,
    ctx: {
      tools: {
        guard(callback) {
          guards.push(callback)
          return () => {}
        },
      },
    },
  }

  const services = new Map()
  services.set('agents', { get: (id) => (id === sessionId ? agent : undefined), list: () => [agent] })
  services.set('workingDirectory', { get: (target) => target.header.cwd })
  services.set('llm', {
    stream(options) {
      llmCalls.push(options)
      return (async function* () {
        yield { type: 'text-delta', index: 0, text: '这是侧栏给出的解释。' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  })
  services.set('attachments', {
    async saveImage(input) {
      imageSaves.push(input)
      await new Promise((resolve) => setTimeout(resolve, 5))
      return {
        attachmentId: 'att-test-1',
        mediaType: input.mediaType,
        bytes: input.data.length,
        width: 1,
        height: 1,
        name: input.name,
      }
    },
  })

  const ctx = {
    logger: { warn: (...args) => warnings.push(args.join(' ')) },
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
    on: () => () => {},
    get: (name) => services.get(name),
    tools: {
      register(def) {
        registeredTools.push(def)
        return () => {}
      },
    },
    commands: {
      register(def) {
        registeredCommands.set(def.name, def)
        return () => {}
      },
      find(_agent, name) {
        return name === 'plan' ? { name: 'plan' } : registeredCommands.get(name)
      },
      async execute(_agent, line) {
        if (line === '/plan') return { result: { kind: 'success', text: 'Plan mode on. Use /plan off to leave.' } }
        throw new Error(`unexpected command: ${line}`)
      },
    },
    sessionProjections: {
      async register(def) {
        projectionDefs.push(def)
        return { dispose: async () => {} }
      },
    },
    systemPrompt: {
      section(section) {
        promptSections.push(section)
        return () => {}
      },
    },
  }

  try {
    await apply(ctx, { minRounds: 3 })

    assert.equal(registeredTools.length, 1)
    const tool = registeredTools[0]
    assert.equal(tool.name, 'requirement_align')
    assert.equal(registeredCommands.size, 4)
    assert.equal(projectionDefs[0].key, 'requirement-align')
    assert.equal(promptSections[0].name, 'requirement-aligner:policy')
    assert.equal(guards.length, 1)

    const execFor = (callId) => ({ agent, callId, signal: new AbortController().signal })
    const runCommand = async (name, rawInput = '') => registeredCommands.get(name).handler({
      agent,
      rawInput,
      attachments: [],
      signal: new AbortController().signal,
      commandId: 'cmd-test',
    })
    const answer = (payload) => runCommand('requirement-align-answer', JSON.stringify(payload))

    // No handshake yet: dry_run must report the missing UI without locking anything.
    const before = await tool.execute({ action: 'ask', dry_run: true }, execFor('probe-before'))
    assert.equal(before.uiReady, false)
    assert.equal(before.locked, false)
    assert.equal(before.planService, false)
    assert.equal(before.planCommand, true)
    assert.equal(before.probe.ok, true)

    await runCommand('requirement-align-ready')
    const after = await tool.execute({ action: 'ask', dry_run: true }, execFor('probe-after'))
    assert.equal(after.uiReady, true)
    assert.equal(after.modelRoute, 'fake-provider/fake-model')

    assert.equal(guards[0]({ name: 'write' }), undefined)

    const firstAsk = tool.execute({
      action: 'ask',
      understanding: '给导出功能加 CSV 格式。',
      blind_spots: ['不知道导出范围'],
      question: '导出范围？',
      options: [{ label: '全部', description: '当前筛选条件下的全部行' }, { label: '当前页', description: '仅当前可见页' }],
    }, execFor('call-1'))
    await Promise.resolve()
    assert.match(guards[0]({ name: 'write' }), /只读隔离/)
    assert.match(guards[0]({ name: 'pwsh' }), /只读隔离/)
    assert.equal(guards[0]({ name: 'read' }), undefined)
    assert.equal(guards[0]({ name: 'glob' }), undefined)

    // Side-chat question with an image: saveImage is async in DSH 0.3 and must be awaited.
    const dataUrl = 'data:image/png;base64,iVBORw0KGgo='
    const sideResult = await answer({
      callId: 'call-1',
      verb: 'question',
      custom: '导出范围是什么意思？',
      images: [{ name: 'shot.png', dataUrl }],
    })
    assert.equal(sideResult.kind, 'success')
    assert.match(sideResult.text, /已把问题发给侧栏助手/)

    await waitFor(() => llmCalls.some((call) => call.purpose === 'requirement-aligner-side'))
    assert.equal(imageSaves.length, 1)
    assert.ok(imageSaves[0].data instanceof Uint8Array)
    assert.equal(imageSaves[0].mediaType, 'image/png')

    const sideCall = llmCalls.find((call) => call.purpose === 'requirement-aligner-side')
    assert.equal(sideCall.sessionId, sessionId)
    assert.equal(sideCall.reasoningEffort, 'off')
    const content = sideCall.messages[0].content
    assert.ok(content.some((block) => block.type === 'image' && block.attachment.attachmentId === 'att-test-1'))
    const prompt = content.find((block) => block.type === 'text').text
    assert.match(prompt, /^用户此刻的问题：导出范围是什么意思？/)
    assert.match(prompt, /请帮我实现导出/)

    await waitFor(async () => {
      const state = await runCommand('requirement-align-side-state')
      const snapshot = JSON.parse(state.text)
      return snapshot.status === 'idle' && snapshot.messages.some((message) => message.role === 'assistant' && message.text.includes('解释'))
    })

    const round1 = await answer({ callId: 'call-1', verb: 'select', selected: ['全部'] })
    assert.equal(round1.kind, 'success')
    assert.equal(round1.text, '第 1 轮回答已提交。')
    const first = await firstAsk
    assert.deepEqual(first, { answered: true, round: 1, question: '导出范围？', answer: '全部' })
    assert.equal(guards[0]({ name: 'write' }), undefined)

    const reportArgs = {
      action: 'report',
      report: {
        task_understanding: '给导出功能加 CSV 格式。',
        constraints: ['只改导出层'],
        acceptance_criteria: ['点击按钮下载 .csv'],
        out_of_scope: ['流式导出'],
      },
    }
    await assert.rejects(() => tool.execute(reportArgs, execFor('call-early')), /还差 2 轮追问/)

    const askAndAnswer = async (callId, question, label) => {
      const pending = tool.execute({
        action: 'ask',
        understanding: '导出范围已确认。',
        blind_spots: ['列顺序未知'],
        question,
        options: [{ label, description: '按表格列顺序' }, { label: '其他', description: '稍后补充' }],
      }, execFor(callId))
      const delivered = await answer({ callId, verb: 'select', selected: [label] })
      assert.equal(delivered.kind, 'success')
      return pending
    }
    assert.equal((await askAndAnswer('call-2', '列顺序？', '按表格列顺序')).round, 2)
    assert.equal((await askAndAnswer('call-3', '中文乱码要处理吗？', '用 UTF-8 BOM')).round, 3)

    const reportPending = tool.execute(reportArgs, execFor('call-report'))
    await Promise.resolve()
    assert.match(guards[0]({ name: 'write' }), /只读隔离/)
    const savedReply = await answer({ callId: 'call-report', verb: 'confirm' })
    assert.equal(savedReply.kind, 'success')
    assert.ok(savedReply.text.startsWith('REQALIGN_SAVED:'))

    const saved = await reportPending
    assert.equal(saved.saved, true)
    assert.equal(saved.rounds, 3)
    assert.equal(saved.planMode, 'committed')
    assert.ok(saved.path.endsWith(path.join('.dsh', 'requirements.md')))
    assert.equal(guards[0]({ name: 'write' }), undefined)

    const reportText = await fsp.readFile(saved.path, 'utf8')
    assert.match(reportText, /^# 需求对齐报告/)
    assert.match(reportText, /\| 追问轮次 \| 3 \|/)
    assert.match(reportText, /## 任务理解\n\n给导出功能加 CSV 格式。/)
    assert.match(reportText, /## 验收标准\n\n- \[ \] 点击按钮下载 \.csv/)
    assert.match(reportText, /### 第 1 轮/)
    assert.match(reportText, /### 第 3 轮/)
    assert.match(reportText, /用 UTF-8 BOM/)
    assert.deepEqual(warnings, [])
  } finally {
    for (const cleanup of cleanups) {
      try {
        cleanup()
      } catch {
        /* test teardown never masks the assertion */
      }
    }
    await fsp.rm(root, { recursive: true, force: true })
  }
})
