import { existsSync, lstatSync, mkdirSync, realpathSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

export class BrowserMcpError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(`${code}: ${message}`)
    this.name = "BrowserMcpError"
  }
}

export interface PathPolicyOptions {
  allowedReadRoots?: readonly string[]
  excludedDirs?: readonly string[]
}

/** Path parameters whose file the browser reads. Every other path-like parameter is an output. */
const READ_PARAMS = new Set(["filePaths", "sourcePath"])

const RESTRICTED_FILE_PATTERNS: RegExp[] = [
  /^\.env(\..+)?$/i,
  /\.(pem|key|p12|pfx|jks|keystore|kdbx)$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /^(\.npmrc|\.netrc|\.pypirc|\.git-credentials|\.htpasswd|\.bash_history|\.zsh_history)$/i,
  /^(credentials|secrets?)(\.(json|ya?ml|toml))?$/i,
  /\.(keychain|keychain-db)$/i,
  /^cookies(\.sqlite)?(-journal|-wal)?$/i,
  /^login data$/i,
]

const ALLOWED_ENV_NAMES = new Set([".env.example", ".env.sample", ".env.template"])

const RESTRICTED_DIRS = new Set([
  ".ssh",
  ".aws",
  ".gnupg",
  ".azure",
  ".kube",
  ".docker",
  ".config",
  ".codex",
  ".cursor",
  ".claude",
  ".gemini",
  ".codeium",
  ".openclaw",
  ".hermes",
  ".chatcode",
  ".chatcode-secrets",
  ".git",
])

const RESTRICTED_DIR_PREFIXES = new Set([".local/share"])

interface PathParam {
  key: string
  list: boolean
  read: boolean
}

const denied = (key: string, why: string) => new BrowserMcpError("BROWSER_DENIED", `${key}: ${why}`)

function typeIncludes(def: unknown, type: string): boolean {
  const t = (def as { type?: unknown } | undefined)?.type
  return t === type || (Array.isArray(t) && t.includes(type))
}

const normCase = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p)
const inside = (root: string, target: string) => {
  const r = normCase(root)
  const t = normCase(target)
  return t === r || t.startsWith(r + sep)
}

export function expandHome(raw: string): string {
  const trimmed = raw.trim()
  const home = homedir()
  if (trimmed === "~") return home
  if (trimmed.startsWith("~/") || (process.platform === "win32" && trimmed.startsWith("~\\"))) {
    return resolve(home, trimmed.slice(2))
  }
  return resolve(trimmed)
}

export function normalizeReadRoots(roots: readonly string[] | undefined): string[] {
  if (!roots || roots.length === 0) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of roots) {
    if (typeof raw !== "string") continue
    const trimmed = raw.trim()
    if (!trimmed) continue
    const resolved = resolve(expandHome(trimmed))
    if (dirname(resolved) === resolved) {
      throw new BrowserMcpError("BROWSER_CONFIG", `allowedReadRoots cannot include filesystem root "${raw}"`)
    }
    const key = normCase(resolved)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(resolved)
  }
  return out
}

function tryRealpath(p: string): string | null {
  try {
    return realpathSync(p)
  } catch {
    return null
  }
}

function hasRestrictedSegments(base: string, target: string, underHome: boolean): boolean {
  if (!inside(base, target)) return false
  const rel = relative(base, target)
  if (!rel) return false
  const parts = rel.split(/[\\/]+/).filter(Boolean)
  for (let i = 0; i < parts.length; i++) {
    const partLower = parts[i].toLowerCase()
    const prefixLower = parts.slice(0, i + 1).join("/").toLowerCase()
    if (RESTRICTED_DIRS.has(partLower) || RESTRICTED_DIR_PREFIXES.has(prefixLower)) {
      return true
    }
    if (underHome && i === 0 && (partLower === "library" || partLower === "appdata")) {
      return true
    }
    if (!ALLOWED_ENV_NAMES.has(partLower) && RESTRICTED_FILE_PATTERNS.some((re) => re.test(partLower))) {
      return true
    }
  }
  return false
}

export function isSensitivePath(
  targetPath: string,
  root: string,
  excludedDirs: readonly string[] = [],
): boolean {
  for (const excluded of excludedDirs) {
    const exReal = tryRealpath(excluded) ?? resolve(excluded)
    if (inside(exReal, targetPath)) return true
  }
  const home = homedir()
  const homeReal = tryRealpath(home) ?? resolve(home)
  const rootIsHome = normCase(root) === normCase(homeReal)
  if (hasRestrictedSegments(root, targetPath, rootIsHome)) return true

  // Also block sensitive dotdirs/files when the configured root itself sits inside one
  // (e.g. someone adding ~/.ssh directly), without blocking explicit subdirs under
  // Windows AppData\Local\Temp (used by os.tmpdir()).
  if (inside(homeReal, targetPath)) {
    const relFromHome = relative(homeReal, targetPath).split(/[\\/]+/).filter(Boolean)
    for (let i = 0; i < relFromHome.length; i++) {
      const partLower = relFromHome[i].toLowerCase()
      const prefixLower = relFromHome.slice(0, i + 1).join("/").toLowerCase()
      if (RESTRICTED_DIRS.has(partLower) || RESTRICTED_DIR_PREFIXES.has(prefixLower)) {
        return true
      }
    }
  }
  return false
}

export function pathParams(schema: unknown, toolName?: string): PathParam[] {
  const props = (schema as { properties?: Record<string, unknown> } | undefined)?.properties ?? {}
  const out: PathParam[] = []
  for (const [key, def] of Object.entries(props)) {
    if (!/path/i.test(key)) continue
    const list = typeIncludes(def, "array")
    const itemsAreStrings = list && typeIncludes((def as { items?: unknown }).items, "string")
    if (typeIncludes(def, "string") || itemsAreStrings) {
      const read = READ_PARAMS.has(key) || (toolName === "upload_file" && key === "filePath")
      out.push({ key, list, read })
    }
  }
  return out
}

export function urlParams(schema: unknown): string[] {
  const props = (schema as { properties?: Record<string, unknown> } | undefined)?.properties ?? {}
  return Object.entries(props)
    .filter(([key, def]) => key === "url" && typeIncludes(def, "string"))
    .map(([key]) => key)
}

export function pathNotes(
  scratchDir: string,
  schema: unknown,
  allowedReadRoots: readonly string[] = [],
  toolName?: string,
): string {
  const params = pathParams(schema, toolName)
  const notes: string[] = []
  if (params.some((p) => !p.read)) {
    notes.push(`Files are written only inside ${scratchDir}; relative paths resolve there.`)
  }
  if (params.some((p) => p.read)) {
    if (allowedReadRoots.length > 0) {
      notes.push(
        `Readable local files are allowed inside ${scratchDir} or configured read roots (${allowedReadRoots.join(", ")}; sensitive files excluded). For remote/inline files, call stage_upload_file first and pass its returned filePath.`,
      )
    } else {
      notes.push(
        `Readable local files are restricted to ${scratchDir}. For remote/inline files or files outside scratch, call stage_upload_file first and pass its returned filePath (or configure allowedReadRoots in Browser MCP settings).`,
      )
    }
  }
  if (urlParams(schema).length) {
    notes.push("file: URLs are restricted to the browser scratch directory.")
  }
  return notes.join(" ")
}

function ensureScratchRoot(scratchDir: string): string {
  mkdirSync(scratchDir, { recursive: true, mode: 0o700 })
  return realpathSync(scratchDir)
}

function writablePath(scratchDir: string, key: string, raw: string): string {
  if (!raw.trim()) throw denied(key, "empty path")
  const root = ensureScratchRoot(scratchDir)
  const lexical = resolve(scratchDir)
  let target = resolve(scratchDir, raw)
  if (inside(lexical, target)) target = resolve(root, relative(lexical, target))
  if (!inside(root, target)) {
    throw denied(
      key,
      `output must stay inside ${scratchDir} (got ${raw}); pass a relative file name, or omit it to get the data inline`,
    )
  }
  let probe = dirname(target)
  while (!existsSync(probe)) {
    const parent = dirname(probe)
    if (parent === probe) break
    probe = parent
  }
  if (!existsSync(probe) || !inside(root, realpathSync(probe))) {
    throw denied(key, `${raw} resolves outside the scratch directory`)
  }
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
  if (existsSync(target) && lstatSync(target).isSymbolicLink()) {
    throw denied(key, `${raw} is a symlink; refusing to write through it`)
  }
  return target
}

function checkReadableFile(
  scratchDir: string,
  key: string,
  candidatePath: string,
  shown: string,
  opts?: PathPolicyOptions,
): string {
  const scratchRoot = ensureScratchRoot(scratchDir)
  let real: string
  try {
    real = realpathSync(candidatePath)
  } catch {
    throw denied(key, `${shown} does not exist`)
  }
  if (!statSync(real).isFile()) throw denied(key, `${shown} is not a regular file`)
  if (inside(scratchRoot, real)) return real

  const configuredRoots = opts?.allowedReadRoots ?? []
  const matchingRoots: string[] = []
  for (const r of configuredRoots) {
    const rr = tryRealpath(r)
    if (rr && inside(rr, real)) {
      matchingRoots.push(rr)
    }
  }
  if (matchingRoots.length === 0) {
    if (configuredRoots.length > 0) {
      throw denied(
        key,
        `${shown} must be inside ${scratchDir} or configured allowedReadRoots (or stage it first with stage_upload_file)`,
      )
    }
    throw denied(
      key,
      `${shown} must be inside ${scratchDir} (or stage it first with stage_upload_file, or configure allowedReadRoots in Browser MCP settings)`,
    )
  }

  matchingRoots.sort((a, b) => a.length - b.length)
  const outermostRoot = matchingRoots[0]
  const excludedDirs = opts?.excludedDirs ?? []

  if (isSensitivePath(real, outermostRoot, excludedDirs)) {
    throw denied(key, `${shown} is a restricted/sensitive path`)
  }
  const lexicalCandidate = resolve(candidatePath)
  for (const r of configuredRoots) {
    const resolvedRoot = resolve(r)
    if (inside(resolvedRoot, lexicalCandidate) && isSensitivePath(lexicalCandidate, resolvedRoot, excludedDirs)) {
      throw denied(key, `${shown} is a restricted/sensitive path`)
    }
  }
  return real
}

function readablePath(
  scratchDir: string,
  key: string,
  raw: string,
  opts?: PathPolicyOptions,
): string {
  if (!raw.trim()) throw denied(key, "empty path")
  const trimmed = raw.trim()
  const isHomePath =
    trimmed === "~" ||
    trimmed.startsWith("~/") ||
    (process.platform === "win32" && trimmed.startsWith("~\\"))
  const candidate = isHomePath ? expandHome(trimmed) : resolve(scratchDir, trimmed)
  return checkReadableFile(scratchDir, key, candidate, raw, opts)
}

export function checkUrl(scratchDir: string, key: string, raw: string): void {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return
  }
  if (url.protocol === "view-source:") {
    return checkUrl(scratchDir, key, url.pathname + url.search)
  }
  if (url.protocol !== "file:") return
  let path: string
  try {
    path = fileURLToPath(url)
  } catch {
    throw denied(key, "not a valid file: URL")
  }
  try {
    if (statSync(path).isDirectory()) {
      throw denied(key, `${raw} is a directory; open a specific file instead`)
    }
  } catch (err) {
    if (err instanceof BrowserMcpError) throw err
  }
  // file: URL navigations remain strictly confined to scratchDir (no allowedReadRoots).
  checkReadableFile(scratchDir, key, path, raw)
}

export function confineArguments(
  scratchDir: string,
  schema: unknown,
  args: Record<string, unknown>,
  opts?: PathPolicyOptions,
  toolName?: string,
): Record<string, unknown> {
  const out = { ...args }
  for (const key of urlParams(schema)) {
    const value = out[key]
    if (typeof value === "string") checkUrl(scratchDir, key, value)
  }
  for (const param of pathParams(schema, toolName)) {
    const value = out[param.key]
    if (value === undefined || value === null) continue
    if (!param.list && Array.isArray(value)) {
      throw new BrowserMcpError("BAD_REQUEST", `${param.key} must be a single path, not a list`)
    }
    const values: unknown[] = Array.isArray(value) ? value : [value]
    const mapped = values.map((v) => {
      if (typeof v !== "string") {
        throw new BrowserMcpError("BAD_REQUEST", `${param.key} must contain path strings`)
      }
      return param.read
        ? readablePath(scratchDir, param.key, v, opts)
        : writablePath(scratchDir, param.key, v)
    })
    out[param.key] = param.list ? mapped : mapped[0]
  }
  return out
}
