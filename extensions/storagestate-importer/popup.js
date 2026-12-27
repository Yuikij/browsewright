// Session tokens are intentionally never persisted to extension storage.
const PERSIST_FIELDS = ["runnerUrl", "projectId", "profileId", "cookieDomains"]
const SESSION_COOKIE = "browsewright_session"
const LANG_KEY = "bwImporterLang"

const I18N = {
  en: {
    title: "Browsewright Session Importer",
    toggle: "中文",
    hint: "Sign in to the target site in this browser → connect Browsewright → select project/profile → capture & import.",
    lblRunnerUrl: "Browsewright Runner URL",
    connect: "Connect",
    lblToken: "Session token (optional if auth is off or already signed in)",
    tokenPlaceholder: "Optional",
    lblProject: "Project",
    projectPlaceholderConnect: "— Click Connect to load —",
    projectPlaceholderSelect: "— Select project —",
    lblProfile: "Auth Profile",
    profilePlaceholderSelectProject: "— Select a project first —",
    profilePlaceholderLoading: "Loading…",
    profilePlaceholderEmpty: "(No profiles yet — create one in Browsewright)",
    profilePlaceholderSelect: "— Select profile —",
    profilePlaceholderError: "Failed to load profiles",
    lblDomains: "Cookie domains (comma-separated, auto-detected from active tab)",
    capture: "Capture & Import Session",
    errNoUrl: "Please enter the Browsewright Runner URL first.",
    infoConnecting: "Connecting…",
    errNoProjects: "Connected, but no projects found. Create one in Browsewright first.",
    okConnected: "Connected. Pick a project and auth profile to import.",
    errAuth: "Authentication required: sign in to Browsewright in this browser or paste a session token above.",
    errConnect: (m) => `Connection failed: ${m}. Check URL and network.`,
    errNeedSelection: "Connect and select a project and auth profile first.",
    errNoDomains: "No cookie domain detected. Make sure the active tab is on the target site.",
    infoCapturing: "Capturing…",
    errNoTab: "Could not access the active tab. Open this popup on the target site.",
    errEmptyState: "No cookies or localStorage found. Confirm you are signed in on the active tab.",
    errImport: (status, msg) => `Import failed (HTTP ${status}): ${msg}`,
    okImported: (cookies, origins) => `Imported ${cookies} cookies · ${origins} localStorage origins.`,
  },
  zh: {
    title: "Browsewright 登录态采集器",
    toggle: "EN",
    hint: "在本浏览器登录目标站点 → 连接 Browsewright → 选项目/Profile → 一键采集导入。",
    lblRunnerUrl: "Browsewright 运行机地址",
    connect: "连接",
    lblToken: "会话 Token（开鉴权时填；或先在本浏览器登录即免填）",
    tokenPlaceholder: "可留空",
    lblProject: "项目",
    projectPlaceholderConnect: "— 先点「连接」加载 —",
    projectPlaceholderSelect: "— 选择项目 —",
    lblProfile: "登录状态 Profile",
    profilePlaceholderSelectProject: "— 选项目后加载 —",
    profilePlaceholderLoading: "加载中…",
    profilePlaceholderEmpty: "（该项目还没有 Profile，请先在 Browsewright 创建）",
    profilePlaceholderSelect: "— 选择 Profile —",
    profilePlaceholderError: "加载 Profile 失败",
    lblDomains: "采集 cookie 的域名（逗号分隔，已按当前页自动填）",
    capture: "采集当前页面登录态并导入",
    errNoUrl: "请先填写 Browsewright 运行机地址。",
    infoConnecting: "连接中…",
    errNoProjects: "连接成功，但没有项目。请先在 Browsewright 里创建一个项目。",
    okConnected: "已连接。选好项目 / Profile 后即可采集。",
    errAuth: "需要鉴权：在本浏览器登录一下 Browsewright（同地址），或在上方填会话 Token，再点连接。",
    errConnect: (m) => `连接失败：${m}。检查地址 / 网络。`,
    errNeedSelection: "请先连接并选好项目 / Profile。",
    errNoDomains: "没识别到采集域名。请确认当前标签页停在目标站点上。",
    infoCapturing: "采集中…",
    errNoTab: "拿不到当前标签页，请在目标站点页面打开本插件。",
    errEmptyState: "没采到任何 cookie / localStorage。请确认已登录、且当前标签页停在目标站点上。",
    errImport: (status, msg) => `导入失败（HTTP ${status}）：${msg}`,
    okImported: (cookies, origins) => `已导入：${cookies} 个 cookie · ${origins} 个 localStorage origin。`,
  },
}

let lang = (navigator.language || "en").toLowerCase().startsWith("zh") ? "zh" : "en"
const tr = () => I18N[lang]
const $ = (id) => document.getElementById(id)

let projectsCache = []

function applyI18n() {
  const m = tr()
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en"
  document.title = m.title
  $("title").textContent = m.title
  $("langToggle").textContent = m.toggle
  $("hint").textContent = m.hint
  $("lblRunnerUrl").textContent = m.lblRunnerUrl
  $("connect").textContent = m.connect
  $("lblToken").textContent = m.lblToken
  $("token").placeholder = m.tokenPlaceholder
  $("lblProject").textContent = m.lblProject
  $("lblProfile").textContent = m.lblProfile
  $("lblDomains").textContent = m.lblDomains
  $("capture").textContent = m.capture
  if ($("projectId").options.length === 0 || ($("projectId").disabled && projectsCache.length === 0)) {
    fillSelect($("projectId"), [], () => "", () => "", m.projectPlaceholderConnect)
  }
  if ($("profileId").options.length === 0 || ($("profileId").disabled && !$("projectId").value)) {
    fillSelect($("profileId"), [], () => "", () => "", m.profilePlaceholderSelectProject)
  }
}

function setStatus(kind, text) {
  const el = $("status")
  el.className = kind
  el.textContent = text
}

function persist() {
  const data = {}
  for (const f of PERSIST_FIELDS) data[f] = $(f).value
  void chrome.storage.local.set(data)
}

function parseDomains(raw) {
  return (raw || "")
    .split(",")
    .map((d) => d.trim().replace(/^\./, ""))
    .filter(Boolean)
}

const MULTI_PART_TLDS = new Set(["com.cn", "net.cn", "org.cn", "gov.cn", "co.uk", "com.hk"])
function registrableDomain(hostname) {
  const parts = hostname.split(".").filter(Boolean)
  if (parts.length <= 2) return hostname
  const lastTwo = parts.slice(-2).join(".")
  const lastThree = parts.slice(-3).join(".")
  if (MULTI_PART_TLDS.has(lastTwo)) return lastThree
  return lastTwo
}

function mapSameSite(cookie) {
  switch (cookie.sameSite) {
    case "strict":
      return "Strict"
    case "no_restriction":
      return cookie.secure ? "None" : "Lax"
    case "lax":
    case "unspecified":
    default:
      return "Lax"
  }
}

function toPlaywrightCookie(c) {
  return {
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path || "/",
    expires: c.session || c.expirationDate == null ? -1 : Math.round(c.expirationDate),
    httpOnly: Boolean(c.httpOnly),
    secure: Boolean(c.secure),
    sameSite: mapSameSite(c),
  }
}

async function collectCookies(domains) {
  const byKey = new Map()
  for (const domain of domains) {
    let cookies = []
    try {
      cookies = await chrome.cookies.getAll({ domain })
    } catch {
      cookies = []
    }
    for (const c of cookies) {
      byKey.set(`${c.name}|${c.domain}|${c.path}`, toPlaywrightCookie(c))
    }
  }
  return [...byKey.values()]
}

async function collectLocalStorage(tabId) {
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const items = []
        for (let i = 0; i < localStorage.length; i++) {
          const name = localStorage.key(i)
          if (name == null) continue
          items.push({ name, value: localStorage.getItem(name) ?? "" })
        }
        return { origin: location.origin, items }
      },
    })
    return res?.result ?? null
  } catch {
    return null
  }
}

async function ensureSessionCookie(runnerUrl, token) {
  if (!token) return
  try {
    await chrome.cookies.set({ url: runnerUrl, name: SESSION_COOKIE, value: token, path: "/" })
  } catch {
    // ignore
  }
}

function runnerBase() {
  const raw = $("runnerUrl").value.trim().replace(/\/+$/, "")
  if (!raw) return ""
  return /^https?:\/\//i.test(raw) ? raw : `http://${raw}`
}

async function api(path) {
  const resp = await fetch(`${runnerBase()}${path}`, { credentials: "include" })
  const text = await resp.text()
  if (resp.status === 401 || resp.status === 403) {
    throw new Error("AUTH")
  }
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`)
  }
  try {
    return JSON.parse(text).data
  } catch {
    return null
  }
}

function fillSelect(sel, items, getVal, getLabel, placeholder) {
  sel.innerHTML = ""
  if (placeholder != null) {
    const o = document.createElement("option")
    o.value = ""
    o.textContent = placeholder
    sel.appendChild(o)
  }
  for (const it of items) {
    const o = document.createElement("option")
    o.value = getVal(it)
    o.textContent = getLabel(it)
    sel.appendChild(o)
  }
}

async function connect() {
  const m = tr()
  const base = runnerBase()
  if (!base) {
    setStatus("err", m.errNoUrl)
    return
  }
  $("runnerUrl").value = base
  $("connect").disabled = true
  setStatus("info", m.infoConnecting)
  try {
    await ensureSessionCookie(base, $("token").value.trim())
    const projects = await api("/api/projects")
    projectsCache = Array.isArray(projects) ? projects : []
    if (projectsCache.length === 0) {
      setStatus("err", m.errNoProjects)
      return
    }
    const saved = await chrome.storage.local.get(["projectId", "profileId"])
    fillSelect($("projectId"), projectsCache, (p) => p.id, (p) => p.name || p.id, m.projectPlaceholderSelect)
    $("projectId").disabled = false
    if (saved.projectId && projectsCache.some((p) => p.id === saved.projectId)) {
      $("projectId").value = saved.projectId
    }
    await onProjectChange(saved.profileId)
    setStatus("ok", m.okConnected)
  } catch (err) {
    if (err instanceof Error && err.message === "AUTH") {
      setStatus("err", m.errAuth)
    } else {
      setStatus("err", m.errConnect(err instanceof Error ? err.message : String(err)))
    }
  } finally {
    $("connect").disabled = false
  }
}

async function onProjectChange(restoreProfileId) {
  const m = tr()
  const project = projectsCache.find((p) => p.id === $("projectId").value)
  $("profileId").disabled = true
  fillSelect($("profileId"), [], () => "", () => "", m.profilePlaceholderLoading)
  $("capture").disabled = true
  if (!project) return

  try {
    const profiles = await api(`/api/projects/${encodeURIComponent(project.id)}/auth-profiles`)
    const list = Array.isArray(profiles) ? profiles : []
    if (list.length === 0) {
      fillSelect($("profileId"), [], () => "", () => "", m.profilePlaceholderEmpty)
    } else {
      fillSelect($("profileId"), list, (p) => p.id, (p) => p.name || p.id, m.profilePlaceholderSelect)
      $("profileId").disabled = false
      if (restoreProfileId && list.some((p) => p.id === restoreProfileId)) {
        $("profileId").value = restoreProfileId
      }
    }
  } catch {
    fillSelect($("profileId"), [], () => "", () => "", m.profilePlaceholderError)
  }
  refreshCaptureEnabled()
  persist()
}

function refreshCaptureEnabled() {
  $("capture").disabled = !($("projectId").value && $("profileId").value)
}

async function capture() {
  const m = tr()
  const base = runnerBase()
  const projectId = $("projectId").value
  const profileId = $("profileId").value
  const token = $("token").value.trim()
  const domains = parseDomains($("cookieDomains").value)

  if (!base || !projectId || !profileId) {
    setStatus("err", m.errNeedSelection)
    return
  }
  if (domains.length === 0) {
    setStatus("err", m.errNoDomains)
    return
  }

  $("capture").disabled = true
  setStatus("info", m.infoCapturing)
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (!tab?.id) throw new Error(m.errNoTab)

    const cookies = await collectCookies(domains)
    const ls = await collectLocalStorage(tab.id)
    const origins = ls && ls.items.length > 0 ? [{ origin: ls.origin, localStorage: ls.items }] : []

    if (cookies.length === 0 && origins.length === 0) {
      throw new Error(m.errEmptyState)
    }

    await ensureSessionCookie(base, token)
    const resp = await fetch(`${base}/api/auth-profiles/${encodeURIComponent(profileId)}/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        projectId,
        storageStateJson: JSON.stringify({ cookies, origins }),
        postLoginUrl: tab.url,
      }),
    })
    const text = await resp.text()
    if (!resp.ok) {
      let message = text
      try {
        message = JSON.parse(text).message ?? text
      } catch {
        // non-JSON response
      }
      throw new Error(m.errImport(resp.status, message))
    }

    let summary
    try {
      summary = JSON.parse(text).data?.storageStateSummary
    } catch {
      summary = undefined
    }
    const cookieCount = summary?.cookieCount ?? cookies.length
    const originCount = summary?.originCount ?? origins.length
    setStatus("ok", m.okImported(cookieCount, originCount))
  } catch (err) {
    setStatus("err", err instanceof Error ? err.message : String(err))
  } finally {
    refreshCaptureEnabled()
  }
}

async function autofillDomains() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
    if (!tab?.url) return
    const reg = registrableDomain(new URL(tab.url).hostname)
    const existing = parseDomains($("cookieDomains").value)
    if (reg && !existing.includes(reg)) {
      $("cookieDomains").value = [...existing, reg].join(",")
    }
  } catch {
    // ignore
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  const saved = await chrome.storage.local.get([...PERSIST_FIELDS, LANG_KEY])
  if (saved[LANG_KEY] === "zh" || saved[LANG_KEY] === "en") {
    lang = saved[LANG_KEY]
  }
  applyI18n()

  if (saved.runnerUrl) $("runnerUrl").value = saved.runnerUrl
  if (saved.cookieDomains) $("cookieDomains").value = saved.cookieDomains
  await autofillDomains()

  $("langToggle").addEventListener("click", () => {
    lang = lang === "zh" ? "en" : "zh"
    void chrome.storage.local.set({ [LANG_KEY]: lang })
    applyI18n()
  })
  $("connect").addEventListener("click", () => void connect())
  $("projectId").addEventListener("change", () => void onProjectChange())
  $("profileId").addEventListener("change", () => {
    refreshCaptureEnabled()
    persist()
  })
  $("runnerUrl").addEventListener("input", persist)
  $("cookieDomains").addEventListener("input", persist)
  $("capture").addEventListener("click", () => void capture())

  if (saved.runnerUrl) void connect()
})
