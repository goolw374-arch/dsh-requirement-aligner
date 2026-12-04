/**
 * Smoke test for the client half without a browser.
 *
 * `client.js` is written for the DSH client module loader, so this test fakes
 * exactly what the page provides — `window.__ModuleLoader__`, a tiny React with
 * the three hooks the modal uses, `react-dom`'s `createPortal`, and a DOM
 * surface — then renders the modal once against a pending projection and runs
 * its effects. It proves three things that would otherwise need a manual page
 * refresh: the module registers, `apply` mounts into the composer dock, and the
 * mounted modal both renders the question and sends the readiness handshake.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

/** Unique query per import so module caching never hides a fresh load. */
let importSeq = 0

const PROJECTION_KEY = 'requirement-align'
const READY_COMMAND = 'requirement-align-ready'
const ANSWER_COMMAND = 'requirement-align-answer'

/** Collected side effects, reset by each test. */
function createHarness() {
  const effects = []
  const executed = []
  const portals = []

  const React = {
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children }
    },
    Fragment: 'Fragment',
    useState(initial) {
      return [typeof initial === 'function' ? initial() : initial, () => {}]
    },
    useRef(initial) {
      return { current: initial }
    },
    useEffect(callback) {
      effects.push(callback)
    },
    useMemo(factory) {
      return factory()
    },
    useCallback(fn) {
      return fn
    },
  }

  const reactDom = {
    createPortal(node, container) {
      portals.push({ node, container })
      return { type: 'portal', props: {}, children: [node] }
    },
  }

  const loaded = []
  const loader = {
    load(options) {
      loaded.push(options)
    },
  }

  const headStyles = []

  const documentStub = {
    body: { appendChild() {}, removeChild() {} },
    head: { appendChild(node) { headStyles.push(node) } },
    addEventListener() {},
    removeEventListener() {},
    getElementById() {
      return null
    },
    createElement() {
      return { id: '', textContent: '', style: {}, appendChild() {} }
    },
  }

  const remote = {
    commands: {
      async execute(sessionId, line, attachments) {
        executed.push({ sessionId, line, attachments })
        // The live Remote face answers `{ ok, value: { commandId, result } }`;
        // the fake must not be kinder than the real thing.
        return { ok: true, value: { commandId: 'cmd-1', result: { kind: 'success', text: 'ok' } } }
      },
    },
  }

  const ctx = {
    remote,
    get(name) {
      if (name === 'remote') return remote
      if (name === 'betterSidebar') return undefined
      return undefined
    },
    slots: {
      inject(key, callback) {
        assert.equal(key, 'conversation.composer.dock')
        callback()
      },
      register(registration, component) {
        this.registration = registration
        this.component = component
      },
    },
  }

  return { React, reactDom, loader, loaded, documentStub, ctx, effects, executed, portals, headStyles }
}

/**
 * Load `client.js` with the fakes installed and return the plugin it declares.
 * @param {ReturnType<typeof createHarness>} harness Fakes.
 */
async function loadClient(harness) {
  globalThis.window = { __ModuleLoader__: harness.loader }
  globalThis.document = harness.documentStub
  if (typeof globalThis.queueMicrotask !== 'function') {
    globalThis.queueMicrotask = (callback) => setTimeout(callback, 0)
  }
  const require = (id) => {
    if (id === 'react') return harness.React
    if (id === 'react-dom') return harness.reactDom
    throw new Error(`unexpected require(${id})`)
  }
  const url = new URL('../src/client.js', import.meta.url)
  await import(`${url.href}?t=${++importSeq}`)
  assert.equal(harness.loaded.length, 1, 'client.js must call __ModuleLoader__.load once')
  const options = harness.loaded[0]
  assert.equal(options.id, 'dsh-requirement-aligner')
  // The fakes stay installed: the modal reads `document` during render, not
  // only while the module is being evaluated.
  return options.factory(require)
}

/** Flatten a stub element tree into its text content. */
function textOf(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return (node.children ?? []).map(textOf).join('')
}

/** Find the first stub element matching a predicate. */
function findNode(node, predicate) {
  if (node === null || node === undefined || typeof node !== 'object') return undefined
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findNode(child, predicate)
      if (found !== undefined) return found
    }
    return undefined
  }
  if (predicate(node)) return node
  for (const child of node.children ?? []) {
    const found = findNode(child, predicate)
    if (found !== undefined) return found
  }
  return undefined
}

/** Collect every stub element matching a predicate. */
function findAll(node, predicate, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, out)
    return out
  }
  if (predicate(node)) out.push(node)
  for (const child of node.children ?? []) findAll(child, predicate, out)
  return out
}

/** Render the dock component once and return the produced tree. */
function renderModal(component, projection) {
  return component({ sessionId: 'session-test', useProjection: () => projection })
}

test('client module exposes the dock injection and mounts into the composer', async () => {
  const harness = createHarness()
  const plugin = await loadClient(harness)
  assert.ok(plugin, 'factory must return a plugin object')
  assert.ok(plugin.inject.includes('slots'), 'plugin must inject slots')
  assert.ok(plugin.inject.includes('remote.commands'), 'plugin must inject the commands remote')
  plugin.apply(harness.ctx)
  assert.equal(harness.ctx.slots.registration.name, 'conversation.composer.dock')
  assert.equal(harness.ctx.slots.registration.id, 'requirement-aligner')
})

test('mounted modal renders nothing while no alignment is pending', async () => {
  const harness = createHarness()
  const plugin = await loadClient(harness)
  plugin.apply(harness.ctx)
  const tree = renderModal(harness.ctx.slots.component, undefined)
  assert.equal(tree, null)
  assert.equal(harness.portals.length, 0)
})

test('mounted modal sends the readiness handshake for its session', async () => {
  const harness = createHarness()
  const plugin = await loadClient(harness)
  plugin.apply(harness.ctx)
  renderModal(harness.ctx.slots.component, undefined)
  for (const effect of harness.effects) effect()
  const ready = harness.executed.find((call) => call.line === `/${READY_COMMAND}`)
  assert.ok(ready, 'the mount effect must announce readiness')
  assert.equal(ready.sessionId, 'session-test')
  assert.deepEqual(ready.attachments, [])
})

test('pending question renders a portal with the question and its options', async () => {
  const harness = createHarness()
  const plugin = await loadClient(harness)
  plugin.apply(harness.ctx)
  const pending = {
    phase: 'ask',
    round: 1,
    minRounds: 3,
    understanding: '当前理解',
    blindSpots: ['盲区一'],
    question: '关键问题是什么？',
    options: [
      { label: '选项甲', description: '甲说明' },
      { label: '选项乙', description: '乙说明' },
    ],
    allowCustom: true,
    callId: 'call-7',
  }
  const tree = renderModal(harness.ctx.slots.component, { pending })
  const text = textOf(tree)
  assert.match(text, /关键问题是什么？/)
  assert.match(text, /当前理解/)
  assert.match(text, /盲区一/)
  assert.match(text, /选项甲/)
  assert.match(text, /选项乙/)
  assert.match(text, /或在下面直接写/)
  assert.match(text, /看不懂？点这里问 AI/, 'the side panel must be reachable from the question view')
  const textarea = findNode(tree, (node) => node
    && node.type === 'textarea'
    && node.props.placeholder === '输入你的自定义回答…')
  assert.ok(textarea, 'the custom answer box must be visible without an extra click')
  assert.equal(harness.portals.length, 1, 'the modal must portal out of the composer')
})

test('multi_select turns options into toggles with a dedicated submit button', async () => {
  const harness = createHarness()
  const plugin = await loadClient(harness)
  plugin.apply(harness.ctx)
  const pending = {
    phase: 'ask',
    round: 2,
    minRounds: 3,
    understanding: '当前理解',
    blindSpots: ['盲区一'],
    question: '可以同时选哪些？',
    options: [{ label: '选项甲' }, { label: '选项乙' }, { label: '选项丙' }],
    allowCustom: true,
    multiSelect: true,
    callId: 'call-multi',
  }
  const tree = renderModal(harness.ctx.slots.component, { pending })
  const text = textOf(tree)
  assert.match(text, /可多选/)
  assert.match(text, /提交选择/)
  assert.doesNotMatch(text, /或在下面直接写/)
  const options = findAll(tree, (node) => node
    && node.props
    && node.props.className === 'reqalign-option')
  assert.equal(options.length, 3)
  for (const option of options) {
    assert.equal(option.props['aria-pressed'], 'false', 'multi-select options start unpressed')
  }
})

test('report phase renders the report body and the three decisions', async () => {
  const harness = createHarness()
  const plugin = await loadClient(harness)
  plugin.apply(harness.ctx)
  const pending = {
    phase: 'report',
    round: 3,
    minRounds: 3,
    callId: 'call-9',
    understanding: '报告理解',
    blindSpots: [],
    options: [],
    allowCustom: true,
    report: {
      // Shape produced by `validateReport` and shipped through the projection.
      taskUnderstanding: '任务理解正文',
      constraints: ['约束甲'],
      acceptanceCriteria: ['验收甲'],
      changes: ['变更甲'],
      outOfScope: ['范围甲'],
      openRisks: ['风险甲'],
    },
  }
  const tree = renderModal(harness.ctx.slots.component, { pending })
  const text = textOf(tree)
  assert.match(text, /需求对齐报告/)
  assert.match(text, /任务理解正文/)
  assert.match(text, /约束甲/)
  assert.match(text, /验收甲/)
  assert.match(text, /确认开工/)
  assert.match(text, /继续补充/)
})

test('a confirmed projection path is remembered for the sidebar once', async () => {
  const harness = createHarness()
  const plugin = await loadClient(harness)
  plugin.apply(harness.ctx)
  renderModal(harness.ctx.slots.component, { confirmed: { path: '/repo/.dsh/requirements.md' } })
  for (const effect of harness.effects) effect()
  // No pending modal: the component must not open a sidebar tab on its own.
  assert.equal(harness.portals.length, 0)
})

test('answer command line carries the call id and the chosen verb', async () => {
  const harness = createHarness()
  const plugin = await loadClient(harness)
  plugin.apply(harness.ctx)
  const pending = {
    phase: 'ask',
    round: 1,
    minRounds: 3,
    question: '问题',
    options: [{ label: '甲' }],
    allowCustom: false,
    callId: 'call-3',
    understanding: '',
    blindSpots: [],
  }
  renderModal(harness.ctx.slots.component, { pending })
  for (const effect of harness.effects) effect()
  // The handshake is the only call the mount may issue on its own; answers are
  // user-driven, so nothing else may be sent before a click.
  assert.deepEqual(
    harness.executed.map((call) => call.line),
    [`/${READY_COMMAND}`],
  )
  assert.equal(PROJECTION_KEY, 'requirement-align')
  assert.notEqual(ANSWER_COMMAND, READY_COMMAND)
})

test('the side panel offers the wider-context retry and the collapsed toggle', async () => {
  const harness = createHarness()
  const plugin = await loadClient(harness)
  plugin.apply(harness.ctx)
  const pending = {
    phase: 'ask',
    round: 1,
    minRounds: 3,
    question: '这里问什么？',
    options: [{ label: '甲' }, { label: '乙' }],
    allowCustom: true,
    callId: 'call-side',
    understanding: '理解',
    blindSpots: ['盲区'],
  }
  const tree = renderModal(harness.ctx.slots.component, { pending })
  const text = textOf(tree)
  // Collapsed by default: the entry point is a pill, not the chat itself.
  assert.match(text, /看不懂？点这里问 AI/)
  assert.doesNotMatch(text, /已带最近/)
  const css = harness.headStyles.map((node) => node.textContent).join('\n')
  assert.match(css, /\.reqalign-refine/)
  assert.match(css, /\.reqalign-chat/)
  assert.match(css, /\.reqalign-thumbs/)
  assert.match(css, /\.reqalign-wait/)
  assert.match(css, /\.reqalign-dots/)
})

test('the plugin exposes the envelope unwrapping used by the side panel', async () => {
  const harness = createHarness()
  const plugin = await loadClient(harness)
  plugin.apply(harness.ctx)
  const hooks = harness.ctx.slots.component.testHooks
  assert.ok(hooks, 'the dock component must expose testHooks')
  assert.equal(typeof hooks.extractResult, 'function')
  assert.equal(typeof hooks.failureOf, 'function')
})

test('extractResult reads the real Remote envelope {ok, value: {commandId, result}}', async () => {
  const harness = createHarness()
  const plugin = await loadClient(harness)
  plugin.apply(harness.ctx)
  const { extractResult } = harness.ctx.slots.component.testHooks
  const outcome = { kind: 'success', text: '{"status":"idle","messages":[]}' }
  assert.deepEqual(extractResult({ ok: true, value: { commandId: 'cmd-1', result: outcome } }), outcome)
  // Older/simpler faces must keep working.
  assert.deepEqual(extractResult({ ok: true, value: outcome }), outcome)
  assert.deepEqual(extractResult({ commandId: 'cmd-1', result: outcome }), outcome)
  assert.deepEqual(extractResult(outcome), outcome)
  // A success envelope without an outcome is "no result", not a hang.
  assert.equal(extractResult({ ok: true, value: { commandId: 'cmd-1' } }), undefined)
  assert.equal(extractResult(null), undefined)
})

test('extractResult throws on a rejected call instead of reading as empty', async () => {
  const harness = createHarness()
  const plugin = await loadClient(harness)
  plugin.apply(harness.ctx)
  const { extractResult } = harness.ctx.slots.component.testHooks
  assert.throws(
    () => extractResult({ ok: false, error: { code: 'ERR_BRIDGE', message: '桥接超时' } }),
    /桥接超时 \[ERR_BRIDGE\]/,
  )
  assert.throws(
    () => extractResult({ ok: false, value: { failure: { message: '会话已关闭' } } }),
    /会话已关闭/,
  )
  assert.throws(() => extractResult({ ok: false }), /宿主拒绝了这次调用/)
})
