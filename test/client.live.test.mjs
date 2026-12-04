/**
 * Behavioural test for the "问 AI" side panel, without a browser.
 *
 * The smoke test renders once with no-op state; this one runs the modal
 * against a tiny but *live* React store: state slots persist, setters schedule
 * a re-render, effects run after render with real dependency comparison. That
 * is enough to drive the panel the way a person does — open the aside, type a
 * question, press 发送 — and assert what the screen ends up showing once the
 * Host answers.
 *
 * The fake Remote speaks the real envelope (`{ ok, value: { commandId, result } }`),
 * which is exactly the shape the panel used to fail to unwrap: host answered,
 * polling worked, and the panel still spun forever. If that regression returns,
 * this test fails.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

/** Unique query per import so module caching never hides a fresh load. */
let importSeq = 0

const PROJECTION_KEY = 'requirement-align'
const READY_COMMAND = 'requirement-align-ready'
const ANSWER_COMMAND = 'requirement-align-answer'
const SIDE_STATE_COMMAND = 'requirement-align-side-state'

const h = (type, props, ...children) => ({ type, props: props ?? {}, children })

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

/** Flatten a stub element tree into its text content. */
function textOf(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  return (node.children ?? []).map(textOf).join('')
}

/**
 * A minimal React whose state actually persists between renders.
 * @returns Harness with `mount`, `tree`, and teardown.
 */
function createLiveReact() {
  const slots = []
  let hookIndex = 0
  let pending = false
  let component = null
  let props = null
  let tree = null
  let renders = 0
  let fired = []

  const schedule = () => {
    if (pending) return
    pending = true
    queueMicrotask(() => {
      if (component) render()
    })
  }

  function render() {
    pending = false
    renders += 1
    assert.ok(renders < 500, 'component re-rendered too often — likely an effect loop')
    hookIndex = 0
    fired = []
    tree = component(props)
    // Passive effects run after the tree is produced, like React after paint.
    for (const slot of fired) {
      if (typeof slot.cleanup === 'function') {
        try {
          slot.cleanup()
        } catch {
          /* a stale cleanup must not break the test */
        }
        slot.cleanup = undefined
      }
      const cleanup = slot.effect()
      slot.cleanup = typeof cleanup === 'function' ? cleanup : undefined
    }
    return tree
  }

  const React = {
    createElement: h,
    Fragment: 'Fragment',
    useState(initial) {
      const index = hookIndex
      hookIndex += 1
      let slot = slots[index]
      if (!slot || slot.kind !== 'state') {
        slot = { kind: 'state', value: typeof initial === 'function' ? initial() : initial }
        slots[index] = slot
      }
      const setValue = (next) => {
        const value = typeof next === 'function' ? next(slot.value) : next
        if (Object.is(value, slot.value)) return
        slot.value = value
        schedule()
      }
      return [slot.value, setValue]
    },
    useRef(initial) {
      const index = hookIndex
      hookIndex += 1
      let slot = slots[index]
      if (!slot || slot.kind !== 'ref') {
        slot = { kind: 'ref', value: { current: initial } }
        slots[index] = slot
      }
      return slot.value
    },
    useEffect(callback, deps) {
      const index = hookIndex
      hookIndex += 1
      let slot = slots[index]
      if (!slot || slot.kind !== 'effect') slot = { kind: 'effect', deps: undefined }
      slots[index] = slot
      const previous = slot.deps
      const changed = previous === undefined || deps === undefined
        || previous.length !== deps.length
        || deps.some((dep, at) => !Object.is(dep, previous[at]))
      if (!changed) return
      slot.deps = deps === undefined ? undefined : deps.slice()
      slot.effect = callback
      fired.push(slot)
    },
  }

  return {
    React,
    get renders() {
      return renders
    },
    mount(nextComponent, nextProps) {
      component = nextComponent
      props = nextProps
      const first = render()
      return first
    },
    get tree() {
      return tree
    },
  }
}

/** Let timers and scheduled re-renders settle for a while. */
async function settle(ms) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

/**
 * Load client.js with a live React store and a Remote that answers like the
 * Host does, then mount the dock component against a pending projection.
 */
async function mountPanel(options) {
  const live = createLiveReact()
  const executed = []
  let asked = false
  let pollsAfterAsk = 0

  const envelope = (text) => ({ ok: true, value: { commandId: 'cmd', result: { kind: 'success', text } } })

  const remote = {
    commands: {
      async execute(sessionId, line, attachments) {
        executed.push({ sessionId, line, attachments })
        if (line.startsWith(`/${SIDE_STATE_COMMAND}`)) {
          if (options.sideStateFailure) {
            return { ok: false, error: { code: 'ERR_BRIDGE', message: '桥接超时' } }
          }
          if (!asked) {
            return envelope(JSON.stringify({ status: 'idle', messages: [], error: '', note: '', contextLimit: 0, canRefine: false }))
          }
          pollsAfterAsk += 1
          if (pollsAfterAsk <= 2) return envelope(JSON.stringify(options.streamingSnapshot))
          return envelope(JSON.stringify(options.answeredSnapshot))
        }
        if (line.startsWith(`/${ANSWER_COMMAND}`)) {
          if (line.includes('question')) asked = true
          return envelope('已把问题发给侧栏助手，它在右侧面板里回答。')
        }
        return envelope('ok')
      },
    },
  }

  const ctx = {
    remote,
    get(name) {
      return name === 'remote' ? remote : undefined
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

  const documentStub = {
    body: { appendChild() {}, removeChild() {} },
    head: { appendChild() {} },
    addEventListener() {},
    removeEventListener() {},
    getElementById() {
      return null
    },
    createElement() {
      return { id: '', textContent: '', style: {}, appendChild() {} }
    },
  }

  const loader = { load(loadedOptions) { this.options = loadedOptions } }

  globalThis.window = { __ModuleLoader__: loader }
  globalThis.document = documentStub
  if (typeof globalThis.queueMicrotask !== 'function') {
    globalThis.queueMicrotask = (callback) => setTimeout(callback, 0)
  }
  const require = (id) => {
    if (id === 'react') return live.React
    if (id === 'react-dom') return { createPortal: (node) => ({ type: 'portal', props: {}, children: [node] }) }
    throw new Error(`unexpected require(${id})`)
  }

  const url = new URL('../src/client.js', import.meta.url)
  await import(`${url.href}?live=${++importSeq}`)
  const clientOptions = loader.options
  const plugin = clientOptions.factory(require)
  plugin.apply(ctx)
  assert.ok(ctx.slots.component, 'the plugin must register the dock component')

  const projection = {
    [PROJECTION_KEY]: {
      phase: 'ask',
      pending: {
        callId: 'call-live-1',
        round: 1,
        question: '什么是需求对齐？',
        understanding: '先确认需求边界，再进入 Plan 模式。',
        blindSpots: ['范围边界具体指什么'],
        options: ['只解释概念', '举例说明'],
        multiSelect: false,
        allowCustom: true,
      },
    },
    project(key) {
      return this[key]
    },
  }

  live.mount(ctx.slots.component, {
    sessionId: 'session-live',
    phase: 'ask',
    useProjection: (key) => projection.project(key),
  })
  await settle(120)

  return { live, executed, ctx, mockSessionId: 'session-live' }
}

test('the side panel shows the Host answer once polling returns it', async () => {
  const streamingSnapshot = {
    status: 'streaming',
    messages: [
      { id: 'local-u', role: 'user', text: '什么是流式回答' },
      { id: 'local-a', role: 'assistant', text: '' },
    ],
    error: '',
    note: '',
    contextLimit: 5,
    canRefine: false,
  }
  const answeredSnapshot = {
    status: 'idle',
    messages: [
      { id: 'local-u', role: 'user', text: '什么是流式回答' },
      { id: 'a-1', role: 'assistant', text: '流式回答就是模型一边生成、界面一边显示。' },
    ],
    error: '',
    note: '',
    contextLimit: 5,
    canRefine: false,
  }

  const panel = await mountPanel({ streamingSnapshot, answeredSnapshot })

  const toggle = findNode(panel.live.tree, (node) => node.props?.className === 'reqalign-toggle')
  assert.ok(toggle, 'the "看不懂？点这里问 AI" toggle must exist while the aside is closed')
  toggle.props.onClick()

  await settle(80)

  const textarea = findNode(panel.live.tree, (node) => node.type === 'textarea')
  assert.ok(textarea, 'the aside must offer a question input')
  textarea.props.onChange({ target: { value: '什么是流式回答' } })

  await settle(80)

  const sendButton = findNode(panel.live.tree, (node) => node.props?.className === 'reqalign-aside-btn')
  assert.ok(sendButton, 'the aside must offer a send button once text is typed')
  assert.notEqual(sendButton.props.disabled, true, 'send must be enabled with a question typed')
  sendButton.props.onClick()

  await settle(900)

  const screen = textOf(panel.live.tree)
  const askedLines = panel.executed.map((entry) => entry.line)
  assert.ok(
    askedLines.some((line) => line.includes(ANSWER_COMMAND) && line.includes('question')),
    `the question must reach the Host, got: ${askedLines.join(' | ')}`,
  )
  assert.ok(
    askedLines.filter((line) => line.includes(SIDE_STATE_COMMAND)).length >= 2,
    'the panel must poll the Host at least twice while the answer streams',
  )
  assert.ok(
    screen.includes('流式回答就是模型一边生成、界面一边显示。'),
    `the answer must be on screen, got: ${JSON.stringify(screen.slice(0, 400))}`,
  )
  assert.ok(!screen.includes('正在请求模型'), 'once the answer lands the waiting line must be gone')
})

test('a failing state bridge is shown and polling stops instead of spinning', async () => {
  const idleSnapshot = { status: 'idle', messages: [], error: '', note: '', contextLimit: 0, canRefine: false }

  const panel = await mountPanel({
    streamingSnapshot: idleSnapshot,
    answeredSnapshot: idleSnapshot,
    sideStateFailure: true,
  })

  const toggle = findNode(panel.live.tree, (node) => node.props?.className === 'reqalign-toggle')
  assert.ok(toggle, 'the toggle must exist while the aside is closed')
  toggle.props.onClick()
  await settle(80)

  const textarea = findNode(panel.live.tree, (node) => node.props?.className === 'reqalign-input')
  assert.ok(textarea, 'the aside must offer a question input')
  textarea.props.onChange({ target: { value: '什么是核心问题' } })
  await settle(80)

  const sendButton = findNode(panel.live.tree, (node) => node.props?.className === 'reqalign-aside-btn')
  assert.ok(sendButton, 'the send button must be there')
  sendButton.props.onClick()

  await settle(1200)

  const screen = textOf(panel.live.tree)
  assert.ok(
    screen.includes('与宿主的状态同步失败'),
    `the bridge failure must be visible, got: ${JSON.stringify(screen.slice(0, 400))}`,
  )
  assert.ok(!screen.includes('正在请求模型'), 'the panel must stop claiming it is waiting')
  const polls = panel.executed.filter((entry) => entry.line.includes(SIDE_STATE_COMMAND)).length
  assert.ok(polls <= 6, `polling must stop after repeated failures, got ${polls} polls`)
})
