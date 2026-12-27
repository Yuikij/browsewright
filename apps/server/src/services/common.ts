import { randomBytes } from "node:crypto"
import { rm } from "node:fs/promises"
import { dirname, join, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

export const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/

export const assertSafeId = (value: string, label = "id"): string => {
  if (!SAFE_ID_REGEX.test(value)) {
    const err = new Error(`Invalid ${label}`) as Error & { statusCode?: number }
    err.statusCode = 400
    throw err
  }
  return value
}

export const assertHttpOrBlankUrl = (rawUrl: string): string => {
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed === "about:blank") return trimmed || "about:blank"
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    const err = new Error(`Invalid URL: ${trimmed}`) as Error & { statusCode?: number }
    err.statusCode = 400
    throw err
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    const err = new Error(`Unsupported URL protocol: ${parsed.protocol}`) as Error & { statusCode?: number }
    err.statusCode = 400
    throw err
  }
  return parsed.toString()
}

export const now = () => new Date().toISOString()
export const createId = (prefix: string) => `${prefix}_${randomBytes(12).toString("base64url")}`
export const escapeSingleQuotedString = (value: string) => value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")
export const escapeTemplateComment = (value: string) => value.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${")

const currentDir = dirname(fileURLToPath(import.meta.url))
export const rootDir = join(currentDir, "../../../../")
export const dataDir = process.env.DATA_DIR ?? join(rootDir, "data")
export const artifactsDir = join(dataDir, "artifacts")
export const appOrigin = process.env.APP_ORIGIN ?? "http://localhost:8787"

/** 持久 profile 的固定 userDataDir：登录沙盒与回放共用同一目录，cookie/指纹/cf_clearance 跨运行保留。 */
export const resolvePersistentProfileDir = (authProfileId: string) => {
  assertSafeId(authProfileId, "authProfileId")
  const parent = resolve(dataDir, "browser-profiles")
  const target = resolve(parent, authProfileId)
  if (!target.startsWith(`${parent}${sep}`)) {
    const err = new Error("Invalid authProfileId path") as Error & { statusCode?: number }
    err.statusCode = 400
    throw err
  }
  return target
}

/**
 * 删除 data/artifacts 下与 run / agent session 对应的产物目录。
 * 删除执行记录时调用，保证截图、回放视频、trace 等磁盘产物随记录一起回收。
 */
export const removeArtifactDirs = async (ids: string[]) => {
  const parent = resolve(artifactsDir)
  await Promise.all(
    ids
      .map((id) => id?.trim())
      .filter((id): id is string => Boolean(id) && SAFE_ID_REGEX.test(id))
      .map((id) => {
        const target = resolve(parent, id)
        if (!target.startsWith(`${parent}${sep}`)) return undefined
        return rm(target, { recursive: true, force: true }).catch(() => undefined)
      }),
  )
}
