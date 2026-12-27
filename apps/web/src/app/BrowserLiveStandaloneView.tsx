import { useCallback, useEffect, useRef, useState } from "react"
import type { BrowserMcpLiveSessionInfo } from "@browsewright/shared"
import {
  Activity,
  CheckCircle2,
  Eye,
  Hand,
  Loader2,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Send,
  User,
  XCircle,
} from "lucide-react"
import { request } from "./api"
import { resolveWebSocketUrl } from "./utils"
import { Button } from "./components/ui/button"
import { lang, setLang } from "../i18n/index.js"

const FALLBACK_WIDTH = 1440
const FALLBACK_HEIGHT = 960
const POINTER_MOVE_MIN_INTERVAL_MS = 25

const COPY = {
  en: {
    connecting: "Connecting to live browser view…",
    endedTitle: "Live browser session ended",
    notFoundTitle: "Live session not found",
    endedDesc:
      "The agent session has been stopped or timed out. Start a new browser request to get a fresh live link.",
    notFoundDesc: "This live link is invalid or has already expired.",
    live: "Live",
    watching: (n: number) => `· ${n} watching`,
    defaultProfile: "Default",
    go: "Go",
    urlReadOnlyHint: "Click Take Over to edit URL",
    takeOver: "Take Over",
    takeoverActive: "Takeover Active",
    releaseControl: "Release Control",
    toggleActivity: "Toggle Agent Activity",
    fullscreen: "Fullscreen",
    waitingFrame: "Waiting for browser frame…",
    manualHint: "Manual control enabled — click, scroll, type, or paste (Ctrl/Cmd+V)",
    quickInputPlaceholder: "Type or paste text / 2FA code / CJK here and press Enter…",
    send: "Send",
    switchingProfile: (name?: string) =>
      `Switching browser profile${name ? ` to ${name}` : ""}…`,
    agentActivity: "Agent Activity",
    noActions: "No actions recorded yet.",
    tab: (n: number) => `Tab ${n}`,
  },
  zh: {
    connecting: "正在连接实时浏览器画面…",
    endedTitle: "实时浏览器会话已结束",
    notFoundTitle: "未找到实时会话",
    endedDesc: "Agent 会话已停止或超时。请重新发起浏览器请求以获取新的实时链接。",
    notFoundDesc: "该实时链接无效或已过期。",
    live: "实时",
    watching: (n: number) => `· ${n} 人观看`,
    defaultProfile: "默认",
    go: "前往",
    urlReadOnlyHint: "点击「接管控制」后可编辑网址",
    takeOver: "接管控制",
    takeoverActive: "接管中",
    releaseControl: "释放控制",
    toggleActivity: "切换动作日志",
    fullscreen: "全屏",
    waitingFrame: "等待浏览器画面…",
    manualHint: "已开启人工接管 — 支持点击、滚动、输入或粘贴（Ctrl/Cmd+V）",
    quickInputPlaceholder: "在此输入或粘贴文本 / 验证码 / 中文，回车发送…",
    send: "发送",
    switchingProfile: (name?: string) =>
      `正在切换浏览器登录态${name ? `至 ${name}` : ""}…`,
    agentActivity: "Agent 动作日志",
    noActions: "暂无操作记录。",
    tab: (n: number) => `标签页 ${n}`,
  },
} as const

const NAMED_KEYS = new Set([
  "Enter",
  "Backspace",
  "Tab",
  "Delete",
  "Escape",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
])

interface LiveControlPayload {
  type:
    | "navigate"
    | "click"
    | "dblclick"
    | "input"
    | "keydown"
    | "scroll"
    | "pointerdown"
    | "pointermove"
    | "pointerup"
    | "select_page"
    | "takeover"
  active?: boolean
  url?: string
  x?: number
  y?: number
  value?: string
  key?: string
  deltaY?: number
  pageId?: string
}

export function BrowserLiveStandaloneView({ token }: { token: string }) {
  const c = COPY[lang]
  const [session, setSession] = useState<BrowserMcpLiveSessionInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [ended, setEnded] = useState(false)
  const [notFound, setNotFound] = useState(false)
  const [hasFrame, setHasFrame] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [takeover, setTakeover] = useState(false)
  const [navInput, setNavInput] = useState("")
  const [quickInput, setQuickInput] = useState("")
  const [showActivity, setShowActivity] = useState(true)
  const [isFullscreen, setIsFullscreen] = useState(false)

  const containerRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const controlSocketRef = useRef<WebSocket | null>(null)
  const draggingPointerIdRef = useRef<number | null>(null)
  const lastPointerMoveAtRef = useRef(0)
  const takeoverRef = useRef(false)

  useEffect(() => {
    takeoverRef.current = takeover
  }, [takeover])

  // Initial fetch
  useEffect(() => {
    let active = true
    setLoading(true)
    setNotFound(false)
    setEnded(false)
    setError(null)
    request<BrowserMcpLiveSessionInfo>(`/api/browser-live/${encodeURIComponent(token)}`)
      .then((res) => {
        if (!active) return
        setSession(res.data)
        setNavInput(res.data.activeUrl)
      })
      .catch(() => {
        if (!active) return
        setNotFound(true)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [token])

  // Events WS (tabs, URL, actions, ended)
  useEffect(() => {
    if (notFound) return undefined
    let disposed = false
    const ws = new WebSocket(resolveWebSocketUrl(`/api/browser-live/${encodeURIComponent(token)}/events`))
    ws.onmessage = (event) => {
      if (disposed || typeof event.data !== "string") return
      try {
        const payload = JSON.parse(event.data) as
          | { type: "state"; data: BrowserMcpLiveSessionInfo }
          | { type: "ended" }
        if (payload.type === "ended") {
          setEnded(true)
          setTakeover(false)
        } else if (payload.type === "state") {
          setSession(payload.data)
          setNavInput((prev) => (document.activeElement?.id === "bw-live-url-input" ? prev : payload.data.activeUrl))
        }
      } catch {
        // ignore malformed event
      }
    }
    return () => {
      disposed = true
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close()
    }
  }, [token, notFound])

  // Binary JPEG stream WS
  useEffect(() => {
    if (notFound || ended) return undefined
    let disposed = false
    const ws = new WebSocket(resolveWebSocketUrl(`/api/browser-live/${encodeURIComponent(token)}/stream`))
    ws.binaryType = "arraybuffer"
    ws.onmessage = (event) => {
      if (disposed || !(event.data instanceof ArrayBuffer) || !canvasRef.current) return
      const blob = new Blob([event.data], { type: "image/jpeg" })
      const frameUrl = URL.createObjectURL(blob)
      const img = new Image()
      img.onload = () => {
        const canvas = canvasRef.current
        const ctx = canvas?.getContext("2d")
        if (!canvas || !ctx || disposed) {
          URL.revokeObjectURL(frameUrl)
          return
        }
        canvas.width = img.width
        canvas.height = img.height
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        setHasFrame(true)
        URL.revokeObjectURL(frameUrl)
      }
      img.src = frameUrl
    }
    return () => {
      disposed = true
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close()
    }
  }, [token, notFound, ended])

  // Control WS (only opened when takeover is allowed and session is live)
  useEffect(() => {
    if (!session?.allowTakeover || ended || notFound) return undefined
    let disposed = false
    const ws = new WebSocket(resolveWebSocketUrl(`/api/browser-live/${encodeURIComponent(token)}/control`))
    controlSocketRef.current = ws
    ws.onopen = () => {
      if (takeoverRef.current) {
        ws.send(JSON.stringify({ type: "takeover", active: true }))
      }
    }
    ws.onmessage = (event) => {
      if (disposed || typeof event.data !== "string") return
      try {
        const payload = JSON.parse(event.data) as
          | { type: "state"; data: BrowserMcpLiveSessionInfo }
          | { type: "error"; message?: string }
        if (payload.type === "state") {
          setSession(payload.data)
          setError(null)
        } else if (payload.type === "error" && payload.message) {
          setError(payload.message)
        }
      } catch {
        // ignore
      }
    }
    return () => {
      disposed = true
      controlSocketRef.current = null
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close()
    }
  }, [token, session?.allowTakeover, ended, notFound])

  // Fullscreen sync
  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener("fullscreenchange", onChange)
    return () => document.removeEventListener("fullscreenchange", onChange)
  }, [])

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      void containerRef.current?.requestFullscreen?.().catch(() => undefined)
    } else {
      void document.exitFullscreen?.().catch(() => undefined)
    }
  }

  const sendControl = useCallback((payload: LiveControlPayload) => {
    const ws = controlSocketRef.current
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload))
    }
  }, [])

  const toggleTakeover = () => {
    setTakeover((prev) => {
      const next = !prev
      sendControl({ type: "takeover", active: next })
      if (next) {
        window.setTimeout(() => canvasRef.current?.focus(), 0)
      }
      return next
    })
  }

  // Native non-passive wheel listener to avoid React passive-event warnings
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return undefined
    const onWheel = (e: WheelEvent) => {
      if (!takeoverRef.current) return
      e.preventDefault()
      sendControl({ type: "scroll", deltaY: e.deltaY })
    }
    canvas.addEventListener("wheel", onWheel, { passive: false })
    return () => canvas.removeEventListener("wheel", onWheel)
  }, [hasFrame, sendControl])

  // Global paste forwarding while takeover is active (outside text inputs)
  useEffect(() => {
    if (!takeover) return undefined
    const onPaste = (e: ClipboardEvent) => {
      const active = document.activeElement
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return
      const text = e.clipboardData?.getData("text/plain")
      if (text) {
        e.preventDefault()
        sendControl({ type: "input", value: text })
      }
    }
    window.addEventListener("paste", onPaste)
    return () => window.removeEventListener("paste", onPaste)
  }, [takeover, sendControl])

  const getCoords = useCallback(
    (canvas: HTMLCanvasElement, clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return null
      const logicalW = session?.viewport.width || FALLBACK_WIDTH
      const logicalH = session?.viewport.height || FALLBACK_HEIGHT
      const x = Math.round(((clientX - rect.left) / rect.width) * logicalW)
      const y = Math.round(((clientY - rect.top) / rect.height) * logicalH)
      return {
        x: Math.max(0, Math.min(logicalW, x)),
        y: Math.max(0, Math.min(logicalH, y)),
      }
    },
    [session?.viewport.width, session?.viewport.height],
  )

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!takeover || e.button !== 0) return
    const coords = getCoords(e.currentTarget, e.clientX, e.clientY)
    if (!coords) return
    e.preventDefault()
    e.currentTarget.focus()
    draggingPointerIdRef.current = e.pointerId
    lastPointerMoveAtRef.current = 0
    e.currentTarget.setPointerCapture(e.pointerId)
    sendControl({ type: "pointerdown", ...coords })
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!takeover || draggingPointerIdRef.current !== e.pointerId) return
    const coords = getCoords(e.currentTarget, e.clientX, e.clientY)
    if (!coords) return
    e.preventDefault()
    if (e.timeStamp - lastPointerMoveAtRef.current < POINTER_MOVE_MIN_INTERVAL_MS) return
    lastPointerMoveAtRef.current = e.timeStamp
    sendControl({ type: "pointermove", ...coords })
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!takeover || draggingPointerIdRef.current !== e.pointerId) return
    const coords = getCoords(e.currentTarget, e.clientX, e.clientY)
    e.preventDefault()
    draggingPointerIdRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    sendControl(coords ? { type: "pointerup", ...coords } : { type: "pointerup" })
  }

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (draggingPointerIdRef.current !== e.pointerId) return
    draggingPointerIdRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    sendControl({ type: "pointerup" })
  }

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!takeover) return
    const coords = getCoords(e.currentTarget, e.clientX, e.clientY)
    if (coords) sendControl({ type: "dblclick", ...coords })
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (!takeover) return
    // Let Ctrl/Cmd+V bubble so the paste event fires naturally
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "v") return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
      e.preventDefault()
      sendControl({ type: "keydown", key: e.metaKey ? "Meta+a" : "Control+a" })
      return
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (NAMED_KEYS.has(e.key)) {
      e.preventDefault()
      sendControl({ type: "keydown", key: e.key })
    } else if (e.key.length === 1) {
      e.preventDefault()
      sendControl({ type: "input", value: e.key })
    }
  }

  const handleNavigate = (e: React.FormEvent) => {
    e.preventDefault()
    if (!takeover || !navInput.trim()) return
    const raw = navInput.trim()
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
    sendControl({ type: "navigate", url })
  }

  const handleQuickInputSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!takeover || !quickInput) return
    sendControl({ type: "input", value: quickInput })
    setQuickInput("")
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-zinc-200">
        <div className="flex items-center gap-3 text-sm">
          <Loader2 className="animate-spin text-emerald-400" size={18} />
          <span>{c.connecting}</span>
        </div>
      </div>
    )
  }

  if (notFound || ended) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 px-6 text-zinc-200">
        <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-8 text-center shadow-2xl">
          <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full bg-zinc-800 text-zinc-400">
            <Eye size={22} />
          </div>
          <h1 className="text-lg font-semibold">
            {ended ? c.endedTitle : c.notFoundTitle}
          </h1>
          <p className="mt-2 text-sm text-zinc-400">
            {ended ? c.endedDesc : c.notFoundDesc}
          </p>
        </div>
      </div>
    )
  }

  return (
    <div ref={containerRef} className="flex h-screen flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      {/* Top Toolbar */}
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-zinc-800 bg-zinc-900/90 px-4 py-2.5 backdrop-blur">
        <div className="flex items-center gap-2 pr-2">
          <span className="relative flex size-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex size-2.5 rounded-full bg-emerald-500" />
          </span>
          <span className="text-xs font-semibold uppercase tracking-wider text-emerald-400">{c.live}</span>
          <span className="text-xs text-zinc-500">{c.watching(session?.viewerCount ?? 1)}</span>
          {session?.activeAuthProfile ? (
            <span
              className="ml-1 inline-flex items-center gap-1 rounded-full border border-violet-500/40 bg-violet-500/15 px-2 py-0.5 text-[11px] font-medium text-violet-200"
              title={session.activeAuthProfile.id}
            >
              <User size={11} />
              <span className="max-w-[140px] truncate">{session.activeAuthProfile.name}</span>
            </span>
          ) : (
            <span className="ml-1 inline-flex items-center gap-1 rounded-full border border-zinc-700 bg-zinc-800/70 px-2 py-0.5 text-[11px] text-zinc-400">
              {c.defaultProfile}
            </span>
          )}
        </div>

        <form onSubmit={handleNavigate} className="flex min-w-[200px] flex-1 items-center gap-1.5">
          <input
            id="bw-live-url-input"
            type="text"
            value={navInput}
            readOnly={!takeover}
            title={takeover ? undefined : c.urlReadOnlyHint}
            onChange={(e) => setNavInput(e.target.value)}
            placeholder="about:blank"
            className={`w-full rounded-lg border px-3 py-1.5 font-mono text-xs outline-none transition ${
              takeover
                ? "border-amber-500/50 bg-zinc-950 text-zinc-100 focus:border-amber-400"
                : "border-zinc-800 bg-zinc-950/60 text-zinc-300"
            }`}
          />
          {takeover && (
            <Button
              size="sm"
              type="submit"
              variant="secondary"
              className="shrink-0 bg-zinc-800 text-zinc-100 hover:bg-zinc-700"
            >
              {c.go}
            </Button>
          )}
        </form>

        <div className="flex items-center gap-1.5">
          {session?.allowTakeover && (
            <Button
              size="sm"
              variant={takeover ? "primary" : "secondary"}
              className={takeover ? "bg-amber-500 text-zinc-950 hover:bg-amber-400" : ""}
              onClick={toggleTakeover}
              title={takeover ? c.releaseControl : c.takeOver}
            >
              {takeover ? <Hand size={14} /> : <Eye size={14} />}
              {takeover ? c.takeoverActive : c.takeOver}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            className="text-zinc-300 hover:bg-zinc-800 hover:text-white"
            onClick={() => setLang(lang === "zh" ? "en" : "zh")}
          >
            {lang === "zh" ? "EN" : "中文"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-zinc-300 hover:bg-zinc-800 hover:text-white"
            onClick={() => setShowActivity((v) => !v)}
            title={c.toggleActivity}
          >
            {showActivity ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-zinc-300 hover:bg-zinc-800 hover:text-white"
            onClick={toggleFullscreen}
            title={c.fullscreen}
          >
            {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </Button>
        </div>
      </header>

      {/* Takeover quick input bar (passwords, 2FA OTPs, mobile keyboards, CJK IME) */}
      {takeover && (
        <form
          onSubmit={handleQuickInputSubmit}
          className="flex shrink-0 flex-wrap items-center gap-2 border-b border-amber-500/40 bg-amber-500/10 px-4 py-1.5"
        >
          <span className="text-[11px] font-medium text-amber-300">{c.manualHint}</span>
          <div className="flex min-w-[220px] flex-1 items-center gap-1.5">
            <input
              type="text"
              value={quickInput}
              onChange={(e) => setQuickInput(e.target.value)}
              placeholder={c.quickInputPlaceholder}
              className="w-full rounded-md border border-amber-500/40 bg-zinc-950/90 px-2.5 py-1 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-amber-400"
            />
            <Button
              size="sm"
              type="submit"
              disabled={!quickInput}
              className="h-7 shrink-0 bg-amber-500 px-2.5 text-xs text-zinc-950 hover:bg-amber-400"
            >
              <Send size={12} />
              {c.send}
            </Button>
          </div>
        </form>
      )}

      {/* Tabs strip */}
      {session && session.pages.length > 0 && (
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-zinc-800/80 bg-zinc-900/50 px-3 py-1.5">
          {session.pages.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                if (takeover && session.allowTakeover) sendControl({ type: "select_page", pageId: p.id })
              }}
              className={`flex max-w-[220px] items-center gap-1.5 truncate rounded-md px-2.5 py-1 text-xs transition ${
                p.active
                  ? "bg-zinc-800 font-medium text-white shadow-sm"
                  : "text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-200"
              } ${takeover && session.allowTakeover ? "cursor-pointer" : "cursor-default"}`}
              title={p.url}
            >
              <span className="truncate">{p.title || p.url || c.tab(p.index)}</span>
            </button>
          ))}
        </div>
      )}

      {error && (
        <div className="border-b border-red-500/30 bg-red-950/60 px-4 py-1.5 text-xs text-red-200">
          {error}
        </div>
      )}

      {/* Main Viewport + Activity Drawer */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <main className="relative flex min-w-0 flex-1 items-center justify-center bg-zinc-950 p-3">
          {!hasFrame && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-xs text-zinc-500">
              <Loader2 className="animate-spin" size={18} />
              <span>{c.waitingFrame}</span>
            </div>
          )}
          <div
            className={`relative max-h-full max-w-full overflow-hidden rounded-xl border shadow-2xl transition ${
              takeover ? "border-amber-400/80 ring-2 ring-amber-400/20" : "border-zinc-800"
            }`}
          >
            <canvas
              ref={canvasRef}
              tabIndex={takeover ? 0 : -1}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerCancel}
              onDoubleClick={handleDoubleClick}
              onKeyDown={handleKeyDown}
              className={`block max-h-[calc(100vh-160px)] max-w-full bg-black object-contain outline-none ${
                takeover ? "cursor-crosshair" : "cursor-default"
              }`}
            />
            {session?.status === "starting" && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-zinc-950/75 text-xs text-zinc-200 backdrop-blur-sm">
                <Loader2 className="animate-spin text-violet-400" size={20} />
                <span>{c.switchingProfile(session.activeAuthProfile?.name)}</span>
              </div>
            )}
          </div>
        </main>

        {showActivity && (
          <aside className="flex w-72 shrink-0 flex-col border-l border-zinc-800 bg-zinc-900/70">
            <div className="flex items-center gap-2 border-b border-zinc-800 px-3.5 py-2.5 text-xs font-semibold text-zinc-300">
              <Activity size={14} className="text-emerald-400" />
              <span>{c.agentActivity}</span>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {(!session || session.recentActions.length === 0) && (
                <p className="py-6 text-center text-xs text-zinc-500">{c.noActions}</p>
              )}
              {session?.recentActions.map((act) => (
                <div
                  key={act.id}
                  className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono font-medium text-zinc-200">{act.tool}</span>
                    {act.status === "running" ? (
                      <Loader2 size={13} className="shrink-0 animate-spin text-amber-400" />
                    ) : act.status === "ok" ? (
                      <CheckCircle2 size={13} className="shrink-0 text-emerald-400" />
                    ) : (
                      <XCircle size={13} className="shrink-0 text-red-400" />
                    )}
                  </div>
                  {(act.target || act.durationMs !== undefined) && (
                    <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-zinc-500">
                      <span className="truncate">{act.target ?? ""}</span>
                      {act.durationMs !== undefined && <span>{act.durationMs}ms</span>}
                    </div>
                  )}
                  {act.error && (
                    <p className="mt-1 break-words text-[11px] text-red-400">{act.error}</p>
                  )}
                </div>
              ))}
            </div>
          </aside>
        )}
      </div>
    </div>
  )
}
