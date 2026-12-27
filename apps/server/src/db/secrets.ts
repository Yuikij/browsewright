import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const SECRET_PREFIX = "enc:v1:"
const CIPHER_ALGORITHM = "aes-256-gcm"
const IV_BYTES = 12
const AUTO_KEY_FILENAME = ".secret.key"

let cachedKeyMaterial: { source: string; key: Buffer } | null = null
let autoKeyMaterial: string | null = null
const warnedMessages = new Set<string>()

const warnOnce = (message: string) => {
  if (warnedMessages.has(message)) {
    return
  }
  warnedMessages.add(message)
  console.warn(`[Browsewright] ${message}`)
}

/**
 * Provision or load a local at-rest encryption key when BROWSEWRIGHT_SECRET_KEY is not set.
 * Keeps newly saved cookies and API keys encrypted on disk without requiring manual setup.
 */
export const initAutoSecretKey = (dir: string): void => {
  if (process.env.BROWSEWRIGHT_SECRET_KEY?.trim()) {
    return
  }
  try {
    mkdirSync(dir, { recursive: true })
    const keyPath = join(dir, AUTO_KEY_FILENAME)
    if (existsSync(keyPath)) {
      const existing = readFileSync(keyPath, "utf8").trim()
      if (existing.length >= 32) {
        autoKeyMaterial = existing
        cachedKeyMaterial = null
        return
      }
    }
    const generated = randomBytes(32).toString("hex")
    writeFileSync(keyPath, generated, { mode: 0o600, encoding: "utf8" })
    autoKeyMaterial = generated
    cachedKeyMaterial = null
  } catch (error) {
    warnOnce(`Could not initialize automatic at-rest secret key: ${error instanceof Error ? error.message : String(error)}`)
  }
}

const resolveKeyMaterial = (): Buffer | null => {
  const source = process.env.BROWSEWRIGHT_SECRET_KEY?.trim() || autoKeyMaterial
  if (!source) {
    cachedKeyMaterial = null
    return null
  }

  if (cachedKeyMaterial?.source === source) {
    return cachedKeyMaterial.key
  }

  const key = createHash("sha256").update(source, "utf8").digest()
  cachedKeyMaterial = { source, key }
  return key
}

export const encryptStoredText = (value: string | null | undefined): string | null => {
  if (value == null) {
    return null
  }

  const key = resolveKeyMaterial()
  if (!key) {
    return value
  }

  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv(CIPHER_ALGORITHM, key, iv)
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()])
  const authTag = cipher.getAuthTag()

  return `${SECRET_PREFIX}${iv.toString("base64url")}.${authTag.toString("base64url")}.${encrypted.toString("base64url")}`
}

export const decryptStoredText = (value: string | null | undefined): string | null => {
  if (value == null) {
    return null
  }

  if (!value.startsWith(SECRET_PREFIX)) {
    return value
  }

  const key = resolveKeyMaterial()
  if (!key) {
    warnOnce("Encrypted persisted secrets were found but BROWSEWRIGHT_SECRET_KEY is not configured; sensitive values will stay unavailable until the key is provided.")
    return null
  }

  const parts = value.slice(SECRET_PREFIX.length).split(".")
  if (parts.length !== 3) {
    warnOnce("Malformed encrypted persisted secret payload was ignored.")
    return null
  }

  const [ivRaw, authTagRaw, encryptedRaw] = parts

  try {
    const iv = Buffer.from(ivRaw, "base64url")
    const authTag = Buffer.from(authTagRaw, "base64url")
    const encrypted = Buffer.from(encryptedRaw, "base64url")
    const decipher = createDecipheriv(CIPHER_ALGORITHM, key, iv)
    decipher.setAuthTag(authTag)

    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8")
  } catch {
    warnOnce("Failed to decrypt persisted secret; check BROWSEWRIGHT_SECRET_KEY. Sensitive values backed by that payload are temporarily unavailable.")
    return null
  }
}
