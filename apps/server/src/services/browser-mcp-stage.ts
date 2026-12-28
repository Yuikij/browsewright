import { createHash, randomBytes } from "node:crypto"
import { lookup } from "node:dns/promises"
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs"
import { isIP } from "node:net"
import { extname, join, relative } from "node:path"
import { BrowserMcpError } from "./browser-mcp-policy.js"

export const MAX_STAGE_FILE_BYTES = 20 * 1024 * 1024
export const MAX_STAGE_TOTAL_BYTES = 200 * 1024 * 1024
export const STAGE_TTL_MS = 24 * 60 * 60 * 1000
export const STAGE_FETCH_TIMEOUT_MS = 30_000
const MAX_REDIRECTS = 5

const MIME_TO_EXT: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
  "application/pdf": ".pdf",
  "text/plain": ".txt",
  "text/csv": ".csv",
  "application/json": ".json",
  "text/markdown": ".md",
  "text/html": ".html",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "application/zip": ".zip",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
}

export interface StagedFileResult {
  filePath: string
  relativePath: string
  fileName: string
  bytes: number
  mimeType: string | null
  sha256: string
}

function normalizeMime(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const clean = raw.split(";")[0]?.trim().toLowerCase()
  return clean || undefined
}

function inferExtension(mimeType?: string, sourceUrl?: string): string {
  const mime = normalizeMime(mimeType)
  if (mime && MIME_TO_EXT[mime]) return MIME_TO_EXT[mime]
  if (sourceUrl) {
    try {
      const pathname = new URL(sourceUrl).pathname
      const match = pathname.match(/\.([a-z0-9]{1,8})$/i)
      if (match) return `.${match[1].toLowerCase()}`
    } catch {
      // ignore invalid URL
    }
  }
  return ".bin"
}

function stripBaseName(raw: string): string {
  const parts = raw.split(/[\\/]+/)
  return parts[parts.length - 1] ?? ""
}

export function sanitizeStageFileName(
  rawName: string | undefined,
  mimeType?: string,
  sourceUrl?: string,
): string {
  const cleaned =
    typeof rawName === "string"
      ? stripBaseName(rawName)
          .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "_")
          .trim()
          .replace(/[. ]+$/, "")
      : ""

  const isInvalid = !cleaned || cleaned === "." || cleaned === ".." || /^\.+$/.test(cleaned)
  if (isInvalid) {
    return `upload-${Date.now()}${inferExtension(mimeType, sourceUrl)}`
  }

  let result = cleaned
  if (result.length > 120) {
    const ext = extname(result).slice(0, 16)
    const stem = result.slice(0, Math.max(1, 120 - ext.length))
    result = `${stem}${ext}`
  }
  return result
}

function parseIpv4(ip: string): number[] | null {
  const parts = ip.split(".")
  if (parts.length !== 4) return null
  const nums = parts.map((p) => {
    if (!/^\d{1,3}$/.test(p)) return -1
    return Number(p)
  })
  if (nums.some((n) => n < 0 || n > 255)) return null
  return nums
}

function isPrivateIpv4(octets: number[]): boolean {
  const [a, b] = octets
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a >= 224) return true
  return false
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "").split("%")[0]
  const v4 = parseIpv4(ip)
  if (v4) return isPrivateIpv4(v4)

  const kind = isIP(ip)
  if (kind !== 6) return true

  if (ip === "::" || ip === "::1") return true
  // Unwrap IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1)
  if (ip.startsWith("::ffff:")) {
    const tail = ip.slice(7)
    const mappedV4 = parseIpv4(tail)
    if (mappedV4) return isPrivateIpv4(mappedV4)
    const hexMatch = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16)
      const lo = parseInt(hexMatch[2], 16)
      return isPrivateIpv4([(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff])
    }
    return true
  }

  // fc00::/7 (unique local), fe80::/10 (link-local), ff00::/8 (multicast)
  const firstHextetMatch = ip.match(/^([0-9a-f]{1,4}):/)
  const firstHextet = firstHextetMatch ? parseInt(firstHextetMatch[1], 16) : 0
  if ((firstHextet & 0xfe00) === 0xfc00) return true
  if ((firstHextet & 0xffc0) === 0xfe80) return true
  if ((firstHextet & 0xff00) === 0xff00) return true
  return false
}

export async function assertPublicStageUrl(rawUrl: string): Promise<URL> {
  let url: URL
  try {
    url = new URL(rawUrl.trim())
  } catch {
    throw new BrowserMcpError("BAD_REQUEST", `Invalid URL: ${rawUrl}`)
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new BrowserMcpError("BROWSER_DENIED", `url: only http:// and https:// URLs are allowed (got ${url.protocol})`)
  }
  if (url.username || url.password) {
    throw new BrowserMcpError("BROWSER_DENIED", "url: embedded credentials are not allowed")
  }

  const allowPrivate = process.env.BROWSEWRIGHT_ALLOW_PRIVATE_STAGE_URLS === "true"
  if (allowPrivate) return url

  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "")
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new BrowserMcpError("BROWSER_DENIED", `url: private/local hostname "${hostname}" is blocked`)
  }

  if (isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new BrowserMcpError("BROWSER_DENIED", `url: private/reserved IP "${hostname}" is blocked`)
    }
    return url
  }

  let addresses: Array<{ address: string }>
  try {
    addresses = await lookup(hostname, { all: true })
  } catch (err) {
    throw new BrowserMcpError(
      "STAGE_FETCH_FAILED",
      `Failed to resolve hostname "${hostname}": ${err instanceof Error ? err.message : String(err)}`,
    )
  }
  if (addresses.length === 0) {
    throw new BrowserMcpError("STAGE_FETCH_FAILED", `Hostname "${hostname}" did not resolve to any address`)
  }
  for (const addr of addresses) {
    if (isPrivateOrReservedIp(addr.address)) {
      throw new BrowserMcpError("BROWSER_DENIED", `url: hostname "${hostname}" resolves to private/reserved IP`)
    }
  }
  return url
}

export async function fetchStageUrl(
  rawUrl: string,
): Promise<{ buffer: Buffer; mimeType?: string; finalUrl: string }> {
  let currentUrl = await assertPublicStageUrl(rawUrl)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), STAGE_FETCH_TIMEOUT_MS)

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await fetch(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
      })

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location")
        if (!location) {
          throw new BrowserMcpError("STAGE_FETCH_FAILED", `Redirect HTTP ${res.status} missing Location header`)
        }
        if (hop === MAX_REDIRECTS) {
          throw new BrowserMcpError("STAGE_FETCH_FAILED", `Too many redirects (>${MAX_REDIRECTS})`)
        }
        await res.body?.cancel().catch(() => undefined)
        const nextUrl = new URL(location, currentUrl).toString()
        currentUrl = await assertPublicStageUrl(nextUrl)
        continue
      }

      if (!res.ok) {
        throw new BrowserMcpError("STAGE_FETCH_FAILED", `HTTP ${res.status} fetching ${currentUrl.toString()}`)
      }

      const contentLengthHeader = res.headers.get("content-length")
      if (contentLengthHeader) {
        const declared = Number(contentLengthHeader)
        if (Number.isFinite(declared) && declared > MAX_STAGE_FILE_BYTES) {
          await res.body?.cancel().catch(() => undefined)
          throw new BrowserMcpError(
            "PAYLOAD_TOO_LARGE",
            `Remote file is ${declared} bytes, exceeding ${MAX_STAGE_FILE_BYTES}-byte limit`,
          )
        }
      }

      const chunks: Buffer[] = []
      let total = 0
      if (res.body) {
        const reader = res.body.getReader()
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            total += value.byteLength
            if (total > MAX_STAGE_FILE_BYTES) {
              await reader.cancel().catch(() => undefined)
              throw new BrowserMcpError(
                "PAYLOAD_TOO_LARGE",
                `Remote file exceeded ${MAX_STAGE_FILE_BYTES}-byte limit`,
              )
            }
            chunks.push(Buffer.from(value))
          }
        } finally {
          reader.releaseLock()
        }
      }

      return {
        buffer: Buffer.concat(chunks, total),
        mimeType: normalizeMime(res.headers.get("content-type") ?? undefined),
        finalUrl: currentUrl.toString(),
      }
    }
    throw new BrowserMcpError("STAGE_FETCH_FAILED", "Exceeded redirect limit")
  } catch (err) {
    if (err instanceof BrowserMcpError) throw err
    if (err instanceof Error && err.name === "AbortError") {
      throw new BrowserMcpError(
        "STAGE_FETCH_FAILED",
        `Timed out downloading URL after ${Math.round(STAGE_FETCH_TIMEOUT_MS / 1000)}s`,
      )
    }
    throw new BrowserMcpError(
      "STAGE_FETCH_FAILED",
      err instanceof Error ? err.message : String(err),
    )
  } finally {
    clearTimeout(timer)
  }
}

function getDirSize(dir: string): number {
  let size = 0
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        size += getDirSize(full)
      } else if (entry.isFile()) {
        size += statSync(full).size
      }
    }
  } catch {
    // ignore transient FS errors
  }
  return size
}

export function pruneStagedFiles(scratchDir: string): void {
  const stagedRoot = join(scratchDir, "staged")
  if (!existsSync(stagedRoot)) return
  const nowMs = Date.now()
  const items: Array<{ path: string; mtimeMs: number; size: number }> = []

  try {
    for (const entry of readdirSync(stagedRoot, { withFileTypes: true })) {
      const full = join(stagedRoot, entry.name)
      try {
        const st = statSync(full)
        if (nowMs - st.mtimeMs > STAGE_TTL_MS) {
          rmSync(full, { recursive: true, force: true })
          continue
        }
        const size = entry.isDirectory() ? getDirSize(full) : st.size
        items.push({ path: full, mtimeMs: st.mtimeMs, size })
      } catch {
        // ignore missing entry
      }
    }
  } catch {
    return
  }

  let totalBytes = items.reduce((acc, item) => acc + item.size, 0)
  if (totalBytes <= MAX_STAGE_TOTAL_BYTES) return

  items.sort((a, b) => a.mtimeMs - b.mtimeMs)
  for (const item of items) {
    if (totalBytes <= MAX_STAGE_TOTAL_BYTES) break
    try {
      rmSync(item.path, { recursive: true, force: true })
      totalBytes -= item.size
    } catch {
      // ignore cleanup failure
    }
  }
}

function decodeBase64Input(raw: string): { buffer: Buffer; mimeType?: string } {
  const trimmed = raw.trim()
  if (!trimmed) {
    throw new BrowserMcpError("BAD_REQUEST", "base64 must not be empty")
  }

  let mimeType: string | undefined
  let payload = trimmed
  const dataUrlMatch = trimmed.match(/^data:([^;,]+)?(?:;charset=[^;,]+)?;base64,(.*)$/is)
  if (dataUrlMatch) {
    mimeType = normalizeMime(dataUrlMatch[1])
    payload = dataUrlMatch[2]
  } else if (/^data:/i.test(trimmed)) {
    throw new BrowserMcpError("BAD_REQUEST", "data: URL must be base64 encoded (data:<mime>;base64,<data>)")
  }

  const compact = payload.replace(/\s+/g, "")
  if (!compact || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact) || compact.length % 4 === 1) {
    throw new BrowserMcpError("BAD_REQUEST", "base64 content is not valid base64")
  }
  const approxBytes = Math.floor((compact.length * 3) / 4)
  if (approxBytes > MAX_STAGE_FILE_BYTES) {
    throw new BrowserMcpError(
      "PAYLOAD_TOO_LARGE",
      `Decoded base64 exceeds ${MAX_STAGE_FILE_BYTES}-byte limit`,
    )
  }

  const buffer = Buffer.from(compact, "base64")
  if (buffer.length > MAX_STAGE_FILE_BYTES) {
    throw new BrowserMcpError(
      "PAYLOAD_TOO_LARGE",
      `Decoded base64 is ${buffer.length} bytes, exceeding ${MAX_STAGE_FILE_BYTES}-byte limit`,
    )
  }
  return { buffer, mimeType }
}

export async function stageUploadFile(
  scratchDir: string,
  args: Record<string, unknown>,
): Promise<StagedFileResult> {
  const hasBase64 = args.base64 !== undefined && args.base64 !== null
  const hasText = args.text !== undefined && args.text !== null
  const hasUrl = args.url !== undefined && args.url !== null
  const sourceCount = Number(hasBase64) + Number(hasText) + Number(hasUrl)

  if (sourceCount !== 1) {
    throw new BrowserMcpError(
      "BAD_REQUEST",
      "Provide exactly one of base64, text, or url.",
    )
  }

  const rawFileName = typeof args.fileName === "string" ? args.fileName : undefined
  const rawMimeType = typeof args.mimeType === "string" ? normalizeMime(args.mimeType) : undefined

  let buffer: Buffer
  let mimeType = rawMimeType
  let sourceUrl: string | undefined

  if (hasBase64) {
    if (typeof args.base64 !== "string") {
      throw new BrowserMcpError("BAD_REQUEST", "base64 must be a string")
    }
    const decoded = decodeBase64Input(args.base64)
    buffer = decoded.buffer
    mimeType = rawMimeType ?? decoded.mimeType
  } else if (hasText) {
    if (typeof args.text !== "string") {
      throw new BrowserMcpError("BAD_REQUEST", "text must be a string")
    }
    buffer = Buffer.from(args.text, "utf8")
    if (buffer.length > MAX_STAGE_FILE_BYTES) {
      throw new BrowserMcpError(
        "PAYLOAD_TOO_LARGE",
        `text content is ${buffer.length} bytes, exceeding ${MAX_STAGE_FILE_BYTES}-byte limit`,
      )
    }
    mimeType = rawMimeType ?? "text/plain"
  } else {
    if (typeof args.url !== "string" || !args.url.trim()) {
      throw new BrowserMcpError("BAD_REQUEST", "url must be a non-empty string")
    }
    const fetched = await fetchStageUrl(args.url)
    buffer = fetched.buffer
    mimeType = rawMimeType ?? fetched.mimeType
    sourceUrl = fetched.finalUrl
  }

  const fileName = sanitizeStageFileName(rawFileName, mimeType, sourceUrl)
  const dirId = `up_${randomBytes(9).toString("base64url")}`
  mkdirSync(scratchDir, { recursive: true, mode: 0o700 })
  const realScratch = realpathSync(scratchDir)
  const targetDir = join(realScratch, "staged", dirId)
  mkdirSync(targetDir, { recursive: true, mode: 0o700 })
  const filePath = join(targetDir, fileName)
  writeFileSync(filePath, buffer, { mode: 0o600 })

  pruneStagedFiles(realScratch)

  const sha256 = createHash("sha256").update(buffer).digest("hex")
  return {
    filePath,
    relativePath: relative(realScratch, filePath).split(/[\\/]+/).join("/"),
    fileName,
    bytes: buffer.length,
    mimeType: mimeType ?? null,
    sha256,
  }
}
