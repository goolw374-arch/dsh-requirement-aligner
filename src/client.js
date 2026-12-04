/**
 * Client half of `dsh-requirement-aligner`.
 *
 * Mounts one element in `conversation.composer.dock` (session-scoped, so it
 * receives `sessionId` and `useProjection`) and portals a centered modal to
 * `document.body` whenever the Host projection reports a pending alignment.
 * The modal cannot be dismissed with Escape or by clicking the backdrop: the
 * only exits are the answers themselves or the explicit cancel action.
 *
 * Loaded through the DSH client module loader; only `react` and `react-dom`
 * are available from the page module graph.
 *
 * @module dsh-requirement-aligner/client
 */

/* global window, document, queueMicrotask */

window.__ModuleLoader__.load({
  id: 'dsh-requirement-aligner',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const { useEffect, useRef, useState } = React
    const h = React.createElement

    const PROJECTION_KEY = 'requirement-align'
    const ANSWER_COMMAND = 'requirement-align-answer'
    const READY_COMMAND = 'requirement-align-ready'
    const SIDE_STATE_COMMAND = 'requirement-align-side-state'
    // Kept in step with DEFAULT_MIN_ROUNDS in logic.js: only used for the
    // "already finished X/3" hint, the Host still enforces the real minimum.
    const MIN_ROUNDS = 3
    const SAVED_PREFIX = 'REQALIGN_SAVED:'
    const STYLE_ID = 'reqalign-style'

    const CSS = `
.reqalign-overlay{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:flex-end;justify-content:center;padding:12px 16px 140px;background:rgba(6,8,12,.18);font-family:inherit}
.reqalign-card{box-sizing:border-box;display:flex;flex-direction:column;width:min(760px,94vw);max-height:min(72vh,660px);overflow:hidden;padding:20px 22px 16px;border-radius:14px;border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.14));background:var(--dsw-alias-bg-layer-2,#1b1f27);color:var(--dsw-alias-label-primary,#e9ecf2);font-size:14px;line-height:1.7;box-shadow:0 18px 60px rgba(0,0,0,.45)}
.reqalign-scroll{flex:1 1 auto;min-height:0;overflow:auto;padding-right:2px}
.reqalign-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
.reqalign-badge{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-brand-primary,#7aa2ff);background:color-mix(in srgb,var(--dsw-alias-brand-primary,#7aa2ff) 14%,transparent)}
.reqalign-hint{font-size:12px;color:var(--dsw-alias-label-tertiary,#8a93a6)}
.reqalign-title{margin:6px 0 14px;font-size:17px;line-height:1.5;font-weight:650}
.reqalign-section{margin:0 0 14px}
.reqalign-label{margin:0 0 4px;font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,#aab2c2);text-transform:none}
.reqalign-text{margin:0;color:var(--dsw-alias-label-primary,#e9ecf2)}
.reqalign-list{margin:0;padding-left:20px;color:var(--dsw-alias-label-secondary,#aab2c2)}
.reqalign-option{display:flex;flex-direction:column;gap:2px;width:100%;margin:8px 0;padding:10px 12px;text-align:left;border-radius:10px;border:1px solid var(--dsw-alias-border-l3,rgba(255,255,255,.16));background:var(--dsw-alias-bg-layer-1,#12151b);color:inherit;font:inherit;cursor:pointer;transition:background .12s ease,border-color .12s ease}
.reqalign-option:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.06));border-color:var(--dsw-alias-brand-primary,#7aa2ff)}
.reqalign-option[disabled]{opacity:.55;cursor:progress}
.reqalign-option[aria-pressed="true"]{border-color:var(--dsw-alias-brand-primary,#7aa2ff);background:color-mix(in srgb,var(--dsw-alias-brand-primary,#7aa2ff) 16%,transparent)}
.reqalign-cols{display:grid;grid-template-columns:minmax(0,1fr) 218px;gap:16px;align-items:start}
.reqalign-aside{box-sizing:border-box;width:280px;flex:0 0 280px;min-width:0;max-height:100%;overflow:auto;border-left:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.1));padding-left:12px}
.reqalign-chat{display:flex;flex-direction:column;gap:8px;margin:8px 0 6px;max-height:220px;overflow:auto}
.reqalign-msg{padding:7px 10px;border-radius:10px;font-size:12.5px;line-height:1.6;white-space:pre-wrap;word-break:break-word}
.reqalign-msg-user{align-self:flex-end;max-width:92%;background:color-mix(in srgb,var(--dsw-alias-brand-primary,#7aa2ff) 18%,transparent);color:var(--dsw-alias-label-primary,#e9ecf2)}
.reqalign-msg-ai{align-self:flex-start;max-width:96%;background:var(--dsw-alias-bg-layer-1,#171b22);border:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.1))}
.reqalign-typing{font-size:12px;color:var(--dsw-alias-label-tertiary,#8a93a6)}
.reqalign-aside-send{display:flex;gap:6px;align-items:flex-end}
.reqalign-aside-send .reqalign-input{flex:1 1 auto;margin-top:0;font-size:12.5px}
.reqalign-aside-send .reqalign-aside-btn{width:auto;margin-top:0;padding:8px 12px}
.reqalign-aside .reqalign-input{margin-top:6px;font-size:12.5px}
.reqalign-aside-btn{width:100%;margin-top:6px;padding:6px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l3,rgba(255,255,255,.16));background:transparent;color:inherit;font:inherit;font-size:12.5px;cursor:pointer}
.reqalign-aside-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.06))}
.reqalign-aside-btn[disabled]{opacity:.5;cursor:progress}
.reqalign-aside-send .reqalign-aside-stop{width:auto;margin-top:0;padding:8px 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l3,rgba(255,255,255,.16));background:transparent;color:var(--dsw-alias-danger,#ff7a7a);font:inherit;font-size:12.5px;cursor:pointer}
.reqalign-aside-send .reqalign-aside-stop:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.06))}
.reqalign-refine{margin-top:6px;padding:4px 10px;border-radius:999px;border:1px solid var(--dsw-alias-border-l3,rgba(255,255,255,.16));background:transparent;color:var(--dsw-alias-link,#7aa2ff);font:inherit;font-size:12px;cursor:pointer}
.reqalign-refine:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.06))}
.reqalign-aside-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.reqalign-toggle{padding:4px 10px;border-radius:999px;border:1px dashed var(--dsw-alias-border-l3,rgba(255,255,255,.16));background:transparent;color:var(--dsw-alias-label-tertiary,#8a93a6);font:inherit;font-size:12px;cursor:pointer}
.reqalign-toggle:hover{color:var(--dsw-alias-label-primary,#e9ecf2);border-color:var(--dsw-alias-brand-primary,#7aa2ff)}
.reqalign-aside-close{padding:2px 8px;border-radius:6px;border:1px solid var(--dsw-alias-border-l3,rgba(255,255,255,.16));background:transparent;color:var(--dsw-alias-label-tertiary,#8a93a6);font:inherit;font-size:11.5px;cursor:pointer}
.reqalign-aside-close:hover{color:var(--dsw-alias-label-primary,#e9ecf2)}
.reqalign-option small{color:var(--dsw-alias-label-tertiary,#8a93a6);font-size:12px}
.reqalign-input{box-sizing:border-box;width:100%;margin-top:10px;padding:10px 12px;border-radius:10px;border:1px solid var(--dsw-alias-border-l3,rgba(255,255,255,.16));background:var(--dsw-alias-bg-base,#0d1016);color:inherit;font:inherit;resize:vertical}
.reqalign-foot{display:flex;align-items:center;justify-content:flex-end;gap:10px;margin-top:16px;padding-top:14px;border-top:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.1))}
.reqalign-btn{padding:8px 16px;border-radius:9px;border:1px solid var(--dsw-alias-border-l3,rgba(255,255,255,.16));background:transparent;color:inherit;font:inherit;cursor:pointer}
.reqalign-btn:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.06))}
.reqalign-btn[disabled]{opacity:.5;cursor:progress}
.reqalign-primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#4c6ef5));color:var(--dsw-alias-label-primary-foreground,#fff);font-weight:600}
.reqalign-error{margin-top:10px;padding:8px 10px;border-radius:8px;font-size:12.5px;color:var(--dsw-alias-state-error-primary,#ff7b7b);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#ff7b7b) 12%,transparent)}
.reqalign-notice{margin-top:10px;padding:8px 10px;border-radius:8px;font-size:12.5px;color:var(--dsw-alias-state-success-primary,#4ec9a0);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#4ec9a0) 12%,transparent)}
.reqalign-report h3{margin:14px 0 4px;font-size:13px;color:var(--dsw-alias-label-secondary,#aab2c2)}
.reqalign-report ul{margin:4px 0;padding-left:20px}
.reqalign-thumbs{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.reqalign-thumb{position:relative;width:56px;height:56px;border-radius:8px;overflow:hidden;border:1px solid var(--dsw-alias-border-l3,rgba(255,255,255,.16))}
.reqalign-thumb img{width:100%;height:100%;object-fit:cover;display:block}
.reqalign-thumb-del{position:absolute;top:1px;right:1px;width:16px;height:16px;line-height:14px;padding:0;border-radius:50%;border:0;background:rgba(0,0,0,.6);color:#fff;font-size:12px;cursor:pointer}
.reqalign-bubble-thumbs{display:flex;gap:5px;flex-wrap:wrap;margin-bottom:5px}
.reqalign-card{animation:reqalign-in .16s ease-out}
@keyframes reqalign-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
.reqalign-btn:focus-visible,.reqalign-option:focus-visible,.reqalign-aside-btn:focus-visible,.reqalign-aside-stop:focus-visible,.reqalign-aside-close:focus-visible,.reqalign-toggle:focus-visible,.reqalign-refine:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#7aa2ff);outline-offset:2px}
.reqalign-scroll{scrollbar-width:thin;overscroll-behavior:contain}
@media (max-width:720px){
  .reqalign-overlay{padding:8px 8px 96px}
  .reqalign-card{width:100%;max-height:84vh;padding:16px 14px 12px}
  .reqalign-cols{grid-template-columns:minmax(0,1fr)}
  .reqalign-aside{width:100%;max-height:none;border-left:0;padding-left:0;margin-top:12px;padding-top:10px;border-top:1px solid var(--dsw-alias-border-l2,rgba(255,255,255,.1))}
  .reqalign-chat{max-height:180px}
}
@media (prefers-reduced-motion:reduce){.reqalign-card{animation:none}}
.reqalign-bubble-thumb{max-width:96px;max-height:72px;border-radius:6px;object-fit:cover;display:block}
.reqalign-wait{display:flex;align-items:center;gap:6px;color:var(--dsw-alias-label-secondary,#aab2c2);font-size:12.5px}
.reqalign-wait-time{margin-left:auto;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary,#8a93a6);font-size:12px}
.reqalign-dots{display:inline-flex;gap:3px;align-items:center}
.reqalign-dots i{width:4px;height:4px;border-radius:50%;background:currentColor;display:block;animation:reqalign-blink 1s infinite ease-in-out}
.reqalign-dots i:nth-child(2){animation-delay:.16s}
.reqalign-dots i:nth-child(3){animation-delay:.32s}
@keyframes reqalign-blink{0%,80%,100%{opacity:.25}40%{opacity:1}}
`

    /**
     * Install the modal stylesheet once per document.
     * @returns {void}
     */
    function ensureStyle() {
      if (typeof document === 'undefined') return
      if (document.getElementById(STYLE_ID)) return
      const element = document.createElement('style')
      element.id = STYLE_ID
      element.textContent = CSS
      document.head.appendChild(element)
    }

    /**
     * Read the sidebar service without assuming the plugin is installed.
     * @param {object} ctx Client context.
     * @returns {object | undefined}
     */
    function sidebarOf(ctx) {
      try {
        return ctx.get('betterSidebar')
      } catch {
        return undefined
      }
    }

    /** Render an error message into a readable string. */
    function messageOf(error) {
      if (error instanceof Error && error.message) return error.message
      return String(error)
    }

    return {
      inject: ['slots', 'remote', 'remote.commands'],
      apply(ctx) {
        ensureStyle()

        /**
         * Send one modal decision to the Host through the answer command.
         * @param {string} sessionId Receiving session.
         * @param {object} payload Answer payload.
         * @returns {Promise<{text: string, kind: string} | undefined>}
         */
        /**
         * Resolve the commands remote face. `ctx.remote` is the documented door;
         * the service lookup is only a fallback for older loader shapes, because
         * a bare `ctx.get('remote')` misses the namespace mounts.
         * @param {object} ctx Client context.
         * @returns {object | undefined}
         */
        function commandsOf(ctx) {
          try {
            const remote = ctx.remote ?? ctx.get('remote')
            return remote && remote.commands ? remote.commands : undefined
          } catch {
            return undefined
          }
        }

        /**
         * Build the error a failed Remote call raises.
         *
         * A `{ ok: false }` envelope carries the failure in `error` (or in
         * `value.failure` on some faces). Folding it into "no result" is what
         * turned a rejected call into an endless "正在请求模型…", so the failure
         * is raised with whatever code and message the Host supplied.
         * @param {any} response Remote response with `ok: false`.
         * @returns {Error} Error carrying the remote code when there is one.
         */
        function failureOf(response) {
          const failure = response.error ?? (response.value && response.value.failure) ?? {}
          const code = typeof failure.code === 'string' && failure.code !== '' ? failure.code : ''
          const message = typeof failure.message === 'string' && failure.message !== ''
            ? failure.message
            : '宿主拒绝了这次调用'
          return new Error(code === '' ? message : `${message} [${code}]`)
        }

        /**
         * Pull the command outcome out of a Remote response.
         *
         * The Remote face answers `{ ok, value: { commandId, result } }`, while
         * older/simpler faces hand back `{ result }` or the bare outcome. Every
         * shape is accepted here — reading only `response.result` is exactly
         * what made the side panel ignore a finished answer and spin forever.
         * @param {unknown} response Remote response.
         * @returns {{kind: 'success' | 'error', text?: string} | undefined} Outcome.
         * @throws {Error} When the envelope reports `ok: false`.
         */
        function extractResult(response) {
          if (!response || typeof response !== 'object') return undefined
          if (response.ok === false) throw failureOf(response)
          const value = response.value
          const layers = [
            value && typeof value === 'object' ? value.result : undefined,
            value,
            response.result,
            response,
          ]
          for (const layer of layers) {
            if (layer && typeof layer === 'object' && typeof layer.kind === 'string') return layer
          }
          return undefined
        }

        async function executeAnswer(sessionId, payload) {
          const commands = commandsOf(ctx)
          if (!commands || typeof commands.execute !== 'function') {
            throw new Error('客户端命令通道不可用（remote.commands 缺失）')
          }
          const line = `/${ANSWER_COMMAND} ${JSON.stringify(payload)}`
          const response = await commands.execute(sessionId, line, [])
          const result = extractResult(response)
          if (!result) console.warn('[requirement-aligner] unexpected answer response', response)
          return result
        }

        /**
         * Shrink one pasted picture before it is sent: a phone screenshot is
         * several megabytes, and the Host only needs enough detail to read it.
         * @param {string} dataUrl Original data URL.
         * @returns {Promise<string>} Downscaled JPEG data URL, or '' when unreadable.
         */
        function downscale(dataUrl) {
          return new Promise((resolve) => {
            const image = document.createElement('img')
            image.onload = () => {
              const longest = Math.max(image.width, image.height)
              const scale = longest > 0 ? Math.min(1, 1280 / longest) : 1
              const canvas = document.createElement('canvas')
              canvas.width = Math.max(1, Math.round(image.width * scale))
              canvas.height = Math.max(1, Math.round(image.height * scale))
              const context = canvas.getContext('2d')
              if (!context) {
                resolve(dataUrl)
                return
              }
              context.drawImage(image, 0, 0, canvas.width, canvas.height)
              try {
                resolve(canvas.toDataURL('image/jpeg', 0.82))
              } catch {
                resolve(dataUrl)
              }
            }
            image.onerror = () => resolve('')
            image.src = dataUrl
          })
        }

        /** Hard cap on pasted pictures, mirroring the Host-side limit. */
        const MAX_IMAGES = 3

        /**
         * Turn files dropped or pasted into the answer box into previews the
         * Host can store.
         * @param {FileList | File[] | null} files Browser files.
         * @returns {Promise<Array<{id: string, name: string, dataUrl: string}>>}
         */
        async function readFiles(files) {
          const picked = Array.from(files || []).filter((file) => /^image\//.test(file.type)).slice(0, MAX_IMAGES)
          const out = []
          for (const file of picked) {
            const raw = await new Promise((resolve) => {
              const reader = new FileReader()
              reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
              reader.onerror = () => resolve('')
              reader.readAsDataURL(file)
            })
            if (raw === '') continue
            const dataUrl = await downscale(raw)
            if (dataUrl === '') continue
            out.push({ id: `${Date.now()}-${out.length}`, name: file.name || '粘贴的图片', dataUrl })
          }
          return out
        }

        /**
         * Announce that a rendered modal exists for this session. The Host only
         * locks a session after a recent handshake, so a stale page (loaded
         * before this plugin was installed) can never strand the agent behind a
         * modal that is not on screen.
         * @param {string} sessionId Receiving session.
         * @returns {Promise<void>}
         */
        async function announceReady(sessionId) {
          try {
            const commands = commandsOf(ctx)
            if (!commands || typeof commands.execute !== 'function') return
            await commands.execute(sessionId, `/${READY_COMMAND}`, [])
          } catch {
            /* a missing handshake only disables locking; never surface it */
          }
        }

        function AlignGate(props) {
          const sessionId = props.sessionId
          const project = typeof props.useProjection === 'function'
            ? props.useProjection
            : () => undefined
          const state = project(PROJECTION_KEY)
          const pending = state && state.pending ? state.pending : null
          const callId = pending ? pending.callId : null

          const [draft, setDraft] = useState('')
          const [busy, setBusy] = useState(false)
          const [error, setError] = useState('')
          const [notice, setNotice] = useState('')
          const [picked, setPicked] = useState([])
          const [chatInput, setChatInput] = useState('')
          const [chat, setChat] = useState({ status: 'idle', messages: [], error: '', note: '', contextLimit: 0, canRefine: false })
          const [attached, setAttached] = useState([])
          const [sentAt, setSentAt] = useState(0)
          const [waitTick, setWaitTick] = useState(0)
          const [wantPoll, setWantPoll] = useState(false)
          const [asideOpen, setAsideOpen] = useState(false)
          const openedRef = useRef('')
          const readyRef = useRef('')
          const firstButtonRef = useRef(null)
          // Consecutive failed state polls; three in a row mean the panel is
          // out of step with the Host and must say so instead of spinning.
          const syncFailuresRef = useRef(0)

          // Tell the Host this page can actually render a modal.
          useEffect(() => {
            if (!sessionId || readyRef.current === sessionId) return
            readyRef.current = sessionId
            announceReady(sessionId)
          }, [sessionId])

          // Every new question starts from a clean local form.
          useEffect(() => {
            setDraft('')
            setBusy(false)
            setError('')
            setNotice('')
            setChatInput('')
            setChat({ status: 'idle', messages: [], error: '' })
          }, [callId])

          // A modal is blocking: Escape must not close it.
          useEffect(() => {
            if (callId === null) return undefined
            const onKeyDown = (event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
              }
            }
            document.addEventListener('keydown', onKeyDown, true)
            return () => document.removeEventListener('keydown', onKeyDown, true)
          }, [callId])

          // Move focus into the modal so the keyboard stays inside it.
          useEffect(() => {
            if (callId === null) return
            setPicked([])
            const timer = setTimeout(() => {
              if (firstButtonRef.current && typeof firstButtonRef.current.focus === 'function') {
                firstButtonRef.current.focus()
              }
            }, 30)
            return () => clearTimeout(timer)
          }, [callId])

          /** Open the persisted report in the right sidebar, once per path. */
          const openInSidebar = (target) => {
            if (!target || openedRef.current === target) return
            openedRef.current = target
            const sidebar = sidebarOf(ctx)
            if (sidebar && typeof sidebar.openFile === 'function') {
              try {
                sidebar.openFile({ sessionId }, target, '需求对齐报告')
              } catch (openError) {
                console.warn('[requirement-aligner] 打开侧边栏失败', openError)
              }
            }
          }

          /**
           * Record one failed state sync. Three failures in a row mean the
           * panel will never catch up (stale page or a changed protocol), so
           * polling stops and the reason is shown instead of an endless
           * "正在请求模型…".
           * @param {unknown} syncError Failure of this attempt.
           * @returns {void}
           */
          const noteSyncFailure = (syncError) => {
            const count = syncFailuresRef.current + 1
            syncFailuresRef.current = count
            const detail = messageOf(syncError)
            if (count >= 3) {
              setWantPoll(false)
              // Stop the elapsed-time repaint too: nothing is streaming any
              // more, and a live 200ms interval would outlive the panel.
              setSentAt(0)
              setChat((current) => ({
                ...current,
                status: current.status === 'streaming' ? 'idle' : current.status,
                error: `与宿主的状态同步失败（连续 ${count} 次）：${detail}。请刷新页面后重新打开侧栏。`,
              }))
              return
            }
            setChat((current) => ({ ...current, error: `与宿主的状态同步失败（第 ${count} 次）：${detail}，正在重试…` }))
          }

          /**
           * Pull the live side-chat state from the Host. The answer streams in
           * Host memory (not session events), so polling is the only channel.
           * @returns {Promise<void>}
           */
          const refreshChat = async () => {
            try {
              const commands = commandsOf(ctx)
              if (!commands || typeof commands.execute !== 'function' || !sessionId) return
              const response = await commands.execute(sessionId, `/${SIDE_STATE_COMMAND}`, [])
              const result = extractResult(response)
              if (!result || result.kind !== 'success' || typeof result.text !== 'string') {
                throw new Error(result && result.kind === 'error' ? (result.text || '宿主拒绝了状态查询') : '状态查询的返回无法解析')
              }
              const live = JSON.parse(result.text)
              syncFailuresRef.current = 0
              setChat({
                status: typeof live.status === 'string' ? live.status : 'idle',
                messages: Array.isArray(live.messages) ? live.messages : [],
                error: typeof live.error === 'string' ? live.error : '',
                note: typeof live.note === 'string' ? live.note : '',
                contextLimit: Number.isFinite(live.contextLimit) ? live.contextLimit : 0,
                canRefine: live.canRefine === true,
              })
            } catch (syncError) {
              /* Keep one bad poll from breaking the modal, but stop hiding it. */
              noteSyncFailure(syncError)
            }
          }

          // While an answer is generating, keep the panel in step with the Host
          // stream. Polling starts the moment a question is sent (the first
          // token is slow, so waiting for a "streaming" snapshot would race the
          // Host and leave the panel blank), and stops once the answer lands.
          const streaming = chat.status === 'streaming'
          useEffect(() => {
            if (callId === null || !asideOpen || !wantPoll) return undefined
            let cancelled = false
            let timer = null
            let elapsed = 0
            const tick = async () => {
              if (cancelled) return
              try {
                await refreshChat()
              } finally {
                if (cancelled) return
                elapsed += 150
                if (elapsed > 120000) {
                  setWantPoll(false)
                  return
                }
                timer = setTimeout(tick, 150)
              }
            }
            tick()
            return () => {
              cancelled = true
              if (timer !== null) clearTimeout(timer)
            }
          }, [callId, asideOpen, wantPoll])

          // The answer landed: stop polling so an idle panel stays quiet.
          useEffect(() => {
            if (!wantPoll) return
            const answered = chat.messages.some((message) => message.role === 'assistant' && message.text !== '')
            if (chat.status === 'idle' && answered) {
              setWantPoll(false)
              setSentAt(0)
            }
          }, [wantPoll, chat.status, chat.messages])

          // Repaint once per 200ms while waiting so the elapsed counter moves.
          useEffect(() => {
            if (sentAt === 0) return undefined
            const timer = setInterval(() => setWaitTick((value) => value + 1), 200)
            return () => clearInterval(timer)
          }, [sentAt])

          // Opening the panel shows whatever the Host already holds.
          useEffect(() => {
            if (callId === null || !asideOpen) return undefined
            refreshChat()
            return undefined
          }, [callId, asideOpen])

          if (!pending) {
            return state && state.confirmed && state.confirmed.path
              ? null
              : null
          }

          const send = async (payload) => {
            if (busy || !sessionId) return null
            setBusy(true)
            setError('')
            setNotice('')
            try {
              const result = await executeAnswer(sessionId, { callId, ...payload })
              if (!result) {
                setError('命令未送达（弹窗可能已失效），请让 AI 重新发起需求对齐。')
                return null
              }
              if (result.kind === 'error') {
                setError(result.text || '提交失败')
                return null
              }
              if (payload.verb === 'confirm' && typeof result.text === 'string' && result.text.startsWith(SAVED_PREFIX)) {
                openInSidebar(result.text.slice(SAVED_PREFIX.length).trim())
                setNotice('报告已保存，并已在右侧栏打开。')
              }
              return result
            } catch (submitError) {
              setError(messageOf(submitError))
              return null
            } finally {
              setBusy(false)
            }
          }

          /** Send the aside question; the Host streams the answer in-place. */
          const askAi = async () => {
            const text = chatInput.trim()
            const shots = attached.slice(0, MAX_IMAGES)
            if (text === '' && shots.length === 0) return
            setChatInput('')
            setAttached([])
            // Paint the turn locally first: the first model token can take a
            // couple of seconds, and a blank panel reads as "it is broken".
            const stamp = Date.now()
            setSentAt(stamp)
            setChat((current) => ({
              ...current,
              status: 'streaming',
              error: '',
              messages: [
                ...current.messages,
                { id: `local-u${stamp}`, role: 'user', text, images: shots },
                { id: `local-a${stamp}`, role: 'assistant', text: '' },
              ],
            }))
            setWantPoll(true)
            const delivered = await send({
              verb: 'question',
              custom: text,
              images: shots.map(({ name, dataUrl }) => ({ name, dataUrl })),
            })
            if (!delivered) {
              // The panel must not keep a local "streaming" bubble for a
              // question the Host never accepted.
              setWantPoll(false)
              setSentAt(0)
              setChat((current) => ({
                ...current,
                status: 'idle',
                error: current.error || '问题没有送达宿主，请重新发送一次。',
              }))
              return
            }
            await refreshChat()
          }

          /** Stop the in-flight side answer and keep whatever text arrived. */
          const stopAnswer = async () => {
            await send({ verb: 'stop', custom: '' })
            await refreshChat()
          }

          const refineAnswer = async () => {
            if (busy) return
            setSentAt(Date.now())
            setWantPoll(true)
            await send({ verb: 'refine', custom: '' })
            await refreshChat()
          }

          const section = (label, body) => h('div', { className: 'reqalign-section' },
            h('p', { className: 'reqalign-label' }, label),
            body)

          const renderQuestion = () => {
            const options = Array.isArray(pending.options) ? pending.options : []
            const multi = pending.multiSelect === true
            const toggle = (label) => {
              if (busy) return
              setPicked((current) => (current.includes(label)
                ? current.filter((item) => item !== label)
                : [...current, label]))
            }
            const streaming = chat.status === 'streaming'
            const messages = Array.isArray(chat.messages) ? chat.messages : []
            const lastMessage = messages.length > 0 ? messages[messages.length - 1] : null
            const waiting = streaming && (lastMessage === null || lastMessage.text === '')
            const elapsed = sentAt === 0 ? '0.0' : Math.max(0, (Date.now() - sentAt) / 1000).toFixed(1)
            const aside = h('aside', { className: 'reqalign-aside' },
              h('div', { className: 'reqalign-aside-head' },
                h('p', { className: 'reqalign-label' }, '看不懂？直接问 AI'),
                h('button', {
                  type: 'button',
                  className: 'reqalign-aside-close',
                  onClick: () => setAsideOpen(false),
                }, '收起')),
              h('p', { className: 'reqalign-hint' },
                '只解释，不替你作答；不消耗追问轮次，也不打断这一轮。'),
              h('div', { className: 'reqalign-chat' },
                messages.map((message) => h('div', {
                  key: message.id,
                  className: 'reqalign-msg ' + (message.role === 'user' ? 'reqalign-msg-user' : 'reqalign-msg-ai'),
                },
                Array.isArray(message.images) && message.images.length > 0
                  ? h('div', { className: 'reqalign-bubble-thumbs' }, message.images.map((image, index) => h('img', {
                    key: index,
                    className: 'reqalign-bubble-thumb',
                    src: image.dataUrl,
                    alt: image.name || '图片',
                  })))
                  : null,
                message.text === '' ? '…' : message.text)),
                waiting
                  ? h('div', { className: 'reqalign-wait' },
                    h('span', { className: 'reqalign-wait-label' }, '正在请求模型…'),
                    h('span', { className: 'reqalign-dots' }, h('i', null), h('i', null), h('i', null)),
                    h('span', { className: 'reqalign-wait-time' }, `${elapsed}s`))
                  : null,
                waiting && Number(elapsed) >= 8
                  ? h('p', { className: 'reqalign-hint' }, '比平时慢了；可以点右下角「停止」再问一次，或直接作答。')
                  : null,
                chat.canRefine
                  ? h('button', {
                    type: 'button',
                    className: 'reqalign-refine',
                    disabled: busy,
                    onClick: () => refineAnswer(),
                  }, '带更多上下文重问')
                  : null),
              chat.note ? h('p', { className: 'reqalign-hint' }, chat.note) : null,
              chat.contextLimit ? h('p', { className: 'reqalign-hint' }, `已带最近 ${chat.contextLimit} 条上下文 · 可连续追问`) : null,
              chat.error ? h('div', { className: 'reqalign-error' }, chat.error) : null,
              attached.length > 0
                ? h('div', { className: 'reqalign-thumbs' }, attached.map((image) => h('div', {
                  key: image.id,
                  className: 'reqalign-thumb',
                },
                h('img', { src: image.dataUrl, alt: image.name }),
                h('button', {
                  type: 'button',
                  className: 'reqalign-thumb-del',
                  title: '移除这张图',
                  onClick: () => setAttached((current) => current.filter((item) => item.id !== image.id)),
                }, '×'))))
                : null,
              h('div', { className: 'reqalign-aside-send' },
                h('textarea', {
                  className: 'reqalign-input',
                  rows: 2,
                  value: chatInput,
                  disabled: streaming,
                  placeholder: '可以贴图提问，例如：你说的「范围边界」具体指什么？',
                  onChange: (event) => setChatInput(event.target.value),
                  onPaste: (event) => {
                    const files = event.clipboardData?.files
                    if (!files || files.length === 0) return
                    event.preventDefault()
                    readFiles(files).then((shots) => setAttached((current) => [...current, ...shots].slice(0, MAX_IMAGES)))
                  },
                  onDragOver: (event) => event.preventDefault(),
                  onDrop: (event) => {
                    const files = event.dataTransfer?.files
                    if (!files || files.length === 0) return
                    event.preventDefault()
                    readFiles(files).then((shots) => setAttached((current) => [...current, ...shots].slice(0, MAX_IMAGES)))
                  },
                }),
                streaming
                  ? h('button', {
                    type: 'button',
                    className: 'reqalign-aside-stop',
                    title: '停止生成，保留已出现的文字',
                    onClick: () => stopAnswer(),
                  }, '停止')
                  : h('button', {
                    type: 'button',
                    className: 'reqalign-aside-btn',
                    disabled: busy || (chatInput.trim() === '' && attached.length === 0),
                    onClick: () => askAi(),
                  }, '发送')))
            const askToggle = asideOpen
              ? null
              : h('button', {
                type: 'button',
                className: 'reqalign-toggle',
                disabled: busy,
                onClick: () => setAsideOpen(true),
              }, '看不懂？点这里问 AI')
            return h(React.Fragment, null,
              h('div', { className: 'reqalign-cols', style: asideOpen ? null : { gridTemplateColumns: 'minmax(0,1fr)' } },
                h('div', null,
                  section('我目前的理解', h('p', { className: 'reqalign-text' }, pending.understanding || '（未填写）')),
                  section('不清楚的盲区', h('ul', { className: 'reqalign-list' },
                    (pending.blindSpots || []).map((item, index) => h('li', { key: index }, item)))),
                  askToggle),
                asideOpen ? aside : null),
              h('div', { className: 'reqalign-section' },
                h('p', { className: 'reqalign-label' },
                  multi ? '可多选，选好后点右下角「提交选择」' : '点选一项，或在下面直接写你的回答'),
                options.map((option, index) => {
                  const active = multi && picked.includes(option.label)
                  return h('button', {
                    key: option.label + index,
                    type: 'button',
                    className: 'reqalign-option',
                    'aria-pressed': active ? 'true' : 'false',
                    disabled: busy,
                    ref: index === 0 ? firstButtonRef : undefined,
                    onClick: () => (multi
                      ? toggle(option.label)
                      : send({ verb: 'select', selected: [option.label], custom: draft })),
                  },
                  h('strong', null, (active ? '✓ ' : '') + option.label),
                  option.description ? h('small', null, option.description) : null)
                })),
              pending.allowCustom === false
                ? null
                : h('textarea', {
                  className: 'reqalign-input',
                  rows: 3,
                  value: draft,
                  disabled: busy,
                  placeholder: multi ? '还可以补充你自己的答案（可留空）…' : '输入你的自定义回答…',
                  onChange: (event) => setDraft(event.target.value),
                }),
              error ? h('div', { className: 'reqalign-error' }, error) : null)
          }

          const renderReport = () => {
            const report = pending.report || {}
            const list = (items, empty) => (items && items.length > 0
              ? h('ul', null, items.map((item, index) => h('li', { key: index }, item)))
              : h('p', { className: 'reqalign-hint' }, empty))
            return h(React.Fragment, null,
              h('div', { className: 'reqalign-report' },
                h('h3', null, '任务理解'),
                h('p', null, report.taskUnderstanding || '（未填写）'),
                h('h3', null, '确认的约束条件'),
                list(report.constraints, '用户未提出额外约束'),
                h('h3', null, '验收标准'),
                list(report.acceptanceCriteria, '（未填写）'),
                h('h3', null, '变更记录'),
                list(report.changes, '无中途变更'),
                h('h3', null, '范围外'),
                list(report.outOfScope, '未声明'),
                h('h3', null, '待解决风险'),
                list(report.openRisks, '无')),
              h('textarea', {
                className: 'reqalign-input',
                rows: 2,
                value: draft,
                disabled: busy,
                placeholder: '要补充或修改的地方（可留空直接确认）…',
                onChange: (event) => setDraft(event.target.value),
              }),
              error ? h('div', { className: 'reqalign-error' }, error) : null,
              notice ? h('div', { className: 'reqalign-notice' }, notice) : null)
          }

          return createPortal(h('div', {
            className: 'reqalign-overlay',
            onMouseDown: (event) => event.stopPropagation(),
            onClick: (event) => event.stopPropagation(),
            onKeyDown: (event) => event.stopPropagation(),
          }, h('div', {
            className: 'reqalign-card',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': '需求对齐',
          },
          h('div', { className: 'reqalign-head' },
            h('span', { className: 'reqalign-badge' },
              pending.phase === 'report' ? '需求对齐报告' : `需求对齐 · 第 ${pending.round} 轮`),
            h('span', { className: 'reqalign-hint' },
              pending.phase === 'report'
                ? '确认后才解除工具封锁'
                : (state && state.answered > 0
                  ? `已完成 ${state.answered}/${MIN_ROUNDS} 轮追问`
                  : '至少 3 轮追问后才能生成报告'))),
          pending.phase === 'report'
            ? h('h2', { className: 'reqalign-title' }, '请审阅《需求对齐报告》')
            : h('h2', { className: 'reqalign-title' }, pending.question),
          h('div', { className: 'reqalign-scroll' },
            pending.phase === 'report' ? renderReport() : renderQuestion()),
          h('div', { className: 'reqalign-foot' },
            h('button', {
              type: 'button',
              className: 'reqalign-btn',
              disabled: busy,
              onClick: () => send({ verb: 'cancel' }),
            }, '取消对齐'),
            pending.phase === 'report'
              ? h(React.Fragment, null,
                h('button', {
                  type: 'button',
                  className: 'reqalign-btn',
                  disabled: busy || draft.trim() === '',
                  onClick: () => send({ verb: 'revise', custom: draft }),
                }, '继续补充'),
                h('button', {
                  type: 'button',
                  ref: firstButtonRef,
                  className: 'reqalign-btn reqalign-primary',
                  disabled: busy,
                  onClick: () => send({ verb: 'confirm' }),
                }, busy ? '正在保存…' : '确认开工'))
              : pending.multiSelect === true
                ? h('button', {
                  type: 'button',
                  className: 'reqalign-btn reqalign-primary',
                  disabled: busy || (picked.length === 0 && draft.trim() === ''),
                  onClick: () => send({ verb: 'select', selected: picked, custom: draft }),
                }, busy ? '提交中…' : '提交选择')
                : (pending.allowCustom === false
                  ? null
                  : h('button', {
                    type: 'button',
                    className: 'reqalign-btn reqalign-primary',
                    disabled: busy || draft.trim() === '',
                    onClick: () => send({ verb: 'custom', custom: draft }),
                  }, busy ? '提交中…' : '提交回答'))))), document.body)
        }

        // Exposed for the smoke tests: unwrapping the Remote envelope is the
        // exact seam that silently swallowed finished answers, and it is pure.
        AlignGate.testHooks = { extractResult, failureOf }

        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register(
          { name: 'conversation.composer.dock', id: 'requirement-aligner' },
          AlignGate,
        ))
      },
    }
  },
})
