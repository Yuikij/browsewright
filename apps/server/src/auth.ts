import type { Grant } from "./db/delivery.js"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { existsSync, readFileSync } from "node:fs"
import { endianness } from "node:os"
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto"

export type LlmScope = "shared" | "per_user"

export interface AuthUser {
  id: string
  username: string
  role: "admin" | "user"
}

export interface AuthSession {
  user: AuthUser | null
  authEnabled: boolean
  llmScope: LlmScope
}

export const IN_DOCKER = existsSync("/.dockerenv")
export const LOOPBACK_NAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"])

export const firstHeaderValue = (value: string | string[] | undefined): string | undefined => {
  if (typeof value === "string") return value.split(",")[0]?.trim() || undefined
  if (Array.isArray(value)) return value[0]?.split(",")[0]?.trim() || undefined
  return undefined
}

export const stripPort = (host: string): string => {
  const lower = host.toLowerCase().trim()
  if (lower.startsWith("[")) {
    const end = lower.indexOf("]")
    return end >= 0 ? lower.slice(0, end + 1) : lower
  }
  return lower.replace(/:\d+$/, "")
}

export const isPrivateDockerBridgeIp = (rawIp: string): boolean => {
  const ip = rawIp.replace(/^::ffff:/, "")
  if (/^10\./.test(ip) || /^192\.168\./.test(ip)) return true
  const m = ip.match(/^172\.(\d{1,3})\./)
  if (m) {
    const second = Number(m[1])
    return second >= 16 && second <= 31
  }
  return false
}

export const isRawLoopbackPeer = (request: FastifyRequest): boolean => {
  const rawIp = (request.socket.remoteAddress || request.ip || "").toLowerCase()
  return rawIp === "127.0.0.1" || rawIp === "::1" || rawIp === "::ffff:127.0.0.1"
}

export const parseProcNetRouteGateways = (
  content: string,
  byteOrder: "LE" | "BE" = endianness(),
): Set<string> => {
  const gateways = new Set<string>()
  const lines = content.split(/\r?\n/)
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i]?.trim()
    if (!line) continue
    const cols = line.split(/\s+/)
    if (cols.length < 4) continue
    const [, destination, gateway, flags] = cols
    if (destination !== "00000000") continue
    if (!gateway || !/^[0-9a-fA-F]{8}$/.test(gateway) || gateway === "00000000") continue
    const parsedFlags = Number.parseInt(flags ?? "", 16)
    if (!Number.isFinite(parsedFlags) || (parsedFlags & 0x2) === 0) continue
    const b0 = Number.parseInt(gateway.slice(0, 2), 16)
    const b1 = Number.parseInt(gateway.slice(2, 4), 16)
    const b2 = Number.parseInt(gateway.slice(4, 6), 16)
    const b3 = Number.parseInt(gateway.slice(6, 8), 16)
    const ip = byteOrder === "LE" ? `${b3}.${b2}.${b1}.${b0}` : `${b0}.${b1}.${b2}.${b3}`
    if (isPrivateDockerBridgeIp(ip)) {
      gateways.add(ip)
    }
  }
  return gateways
}

const loadTrustedDockerGateways = (inDocker = IN_DOCKER): Set<string> => {
  const gateways = new Set<string>()
  if (inDocker) {
    try {
      const routeTable = readFileSync("/proc/net/route", "utf8")
      for (const ip of parseProcNetRouteGateways(routeTable)) {
        gateways.add(ip)
      }
    } catch {
      // Fail closed if /proc/net/route is unavailable or unreadable.
    }
  }
  const extra = process.env.BROWSEWRIGHT_TRUSTED_DOCKER_GATEWAYS ?? ""
  for (const part of extra.split(",")) {
    const normalized = part.trim().toLowerCase().replace(/^::ffff:/, "")
    if (normalized) gateways.add(normalized)
  }
  return gateways
}

export const DOCKER_GATEWAY_IPS: ReadonlySet<string> = loadTrustedDockerGateways()

export const isTrustedDockerGatewayIp = (
  rawIp: string,
  gateways: ReadonlySet<string> = DOCKER_GATEWAY_IPS,
): boolean => gateways.has(rawIp.toLowerCase().replace(/^::ffff:/, ""))

export function isLocalDirectRequest(
  request: FastifyRequest,
  options?: { inDocker?: boolean; dockerGateways?: ReadonlySet<string> },
): boolean {
  if (
    request.headers["x-forwarded-for"] ||
    request.headers["x-forwarded-host"] ||
    request.headers["cf-connecting-ip"] ||
    request.headers.forwarded
  ) {
    return false
  }
  const hostName = stripPort(firstHeaderValue(request.headers.host) ?? "")
  if (!hostName || !LOOPBACK_NAMES.has(hostName)) {
    return false
  }
  const rawIp = (request.socket.remoteAddress || request.ip || "").toLowerCase()
  if (rawIp === "127.0.0.1" || rawIp === "::1" || rawIp === "::ffff:127.0.0.1") {
    return true
  }
  const inDocker = options?.inDocker ?? IN_DOCKER
  const dockerGateways = options?.dockerGateways ?? DOCKER_GATEWAY_IPS
  if (inDocker && isTrustedDockerGatewayIp(rawIp, dockerGateways)) {
    return true
  }
  return false
}

export const authEnabled = ["1", "true", "yes", "on"].includes(
  (process.env.BROWSEWRIGHT_AUTH_ENABLED ?? "").toLowerCase(),
)
export const llmScope: LlmScope = process.env.BROWSEWRIGHT_LLM_SCOPE === "per_user" ? "per_user" : "shared"

export const sharedLlmOwnerKey = "shared"
export const llmOwnerForUser = (user?: AuthUser | null) =>
  authEnabled && llmScope === "per_user" && user ? `user:${user.id}` : sharedLlmOwnerKey

const cookieName = "browsewright_session"
const sessionTtlMs = 1000 * 60 * 60 * 24 * 14
const appOrigin = process.env.APP_ORIGIN ?? ""

export const hashPassword = (password: string) => {
  const salt = randomBytes(16).toString("hex")
  const hash = scryptSync(password, salt, 64).toString("hex")
  return `scrypt:${salt}:${hash}`
}

export const verifyPassword = (password: string, passwordHash: string) => {
  const [kind, salt, expected] = passwordHash.split(":")
  if (kind !== "scrypt" || !salt || !expected) return false
  const actual = scryptSync(password, salt, 64)
  const expectedBuffer = Buffer.from(expected, "hex")
  return expectedBuffer.length === actual.length && timingSafeEqual(actual, expectedBuffer)
}

const parseCookies = (header: string | undefined) => {
  const cookies = new Map<string, string>()
  for (const part of (header ?? "").split(";")) {
    const index = part.indexOf("=")
    if (index <= 0) continue
    cookies.set(part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim()))
  }
  return cookies
}

export const getSessionToken = (request: FastifyRequest) => parseCookies(request.headers.cookie).get(cookieName)

const requestUsesHttps = (request?: FastifyRequest) => {
  if (appOrigin.toLowerCase().startsWith("https://")) {
    return true
  }

  const forwardedProto = request?.headers["x-forwarded-proto"]
  if (typeof forwardedProto === "string") {
    return forwardedProto.split(",").some((value) => value.trim().toLowerCase() === "https")
  }
  if (Array.isArray(forwardedProto)) {
    return forwardedProto.some((value) => value.trim().toLowerCase() === "https")
  }

  return false
}

const sessionCookieAttributes = (request?: FastifyRequest) =>
  `Path=/; HttpOnly; SameSite=Lax${requestUsesHttps(request) ? "; Secure" : ""}`

export const setSessionCookie = (reply: FastifyReply, token: string, request?: FastifyRequest) => {
  reply.header(
    "Set-Cookie",
    `${cookieName}=${encodeURIComponent(token)}; ${sessionCookieAttributes(request)}; Max-Age=${Math.floor(sessionTtlMs / 1000)}`,
  )
}

export const clearSessionCookie = (reply: FastifyReply, request?: FastifyRequest) => {
  reply.header("Set-Cookie", `${cookieName}=; ${sessionCookieAttributes(request)}; Max-Age=0`)
}

export const sessionExpiresAt = () => new Date(Date.now() + sessionTtlMs).toISOString()

export const getRequestUser = (request: FastifyRequest): AuthUser | null =>
  (request as FastifyRequest & { authUser?: AuthUser | null }).authUser ?? null

export const getRequestLlmOwnerKey = (request: FastifyRequest) => llmOwnerForUser(getRequestUser(request))

const isMcpRoute = (route?: string) =>
  route === "/mcp" || route === "/mcp/browser" || route === "/projects/:projectId/mcp"

const isBrowserLiveRoute = (urlPath: string) => urlPath.startsWith("/api/browser-live/")
const isOAuthRoute = (urlPath: string) => urlPath.startsWith("/.well-known/") || urlPath.startsWith("/oauth/")

const isPublicApi = (url: string) =>
  url === "/api/auth/session" ||
  url === "/api/auth/login" ||
  url === "/api/auth/logout" ||
  url === "/api/health" ||
  url === "/api/ready" ||
  url === "/api/metrics"

const agents = new WeakMap<FastifyRequest, Grant>()
export const agentGrant = (req: FastifyRequest) => agents.get(req)
export const actor = (req: FastifyRequest) => agents.get(req)?.id ?? getRequestUser(req)?.id ?? "local"
export const registerAuthHook = (
  app: FastifyInstance,
  resolveUser: (token: string | undefined) => AuthUser | null,
  resolveGrant: (token: string) => Grant | undefined,
  isTaskLinkAuthorized?: (linkId: string, target: { taskRunId?: string; runId?: string }) => boolean,
) => {
  const allowInsecureNoAuth = ["1", "true", "yes", "on"].includes(
    (process.env.BROWSEWRIGHT_ALLOW_INSECURE_NO_AUTH ?? "").toLowerCase(),
  )

  const isAdminOnlyRoute = (method: string, route?: string) => {
    if (!route) return false
    if (method === "PUT" && route === "/api/settings/capabilities") return true
    if ((method === "POST" || method === "DELETE") && (route === "/api/settings/ssh-hosts" || route === "/api/settings/ssh-hosts/:name")) return true
    if (
      route === "/api/browser-mcp/config" ||
      route === "/api/browser-mcp/start" ||
      route === "/api/browser-mcp/stop" ||
      route === "/api/browser-mcp/pairing" ||
      route === "/api/browser-mcp/oauth-clients/:clientId"
    ) {
      return method !== "GET"
    }
    return false
  }

  const isAuthorizedByTaskLink = (request: FastifyRequest, route?: string): boolean => {
    if (!isTaskLinkAuthorized) return false
    const params = (request.params ?? {}) as Record<string, string | undefined>
    const query = (request.query ?? {}) as Record<string, string | undefined>

    if (
      (request.method === "GET" && route === "/api/task-links/:linkId") ||
      (request.method === "POST" && route === "/api/task-links/:linkId/open")
    ) {
      return Boolean(params.linkId && params.linkId.startsWith("lnk_"))
    }

    const linkId = query.linkId?.trim()
    if (!linkId || !linkId.startsWith("lnk_")) return false
    if (request.method !== "GET" && request.method !== "HEAD") return false

    if (route === "/api/task-runs/:taskRunId" || route === "/api/task-runs/:taskRunId/stream") {
      return Boolean(params.taskRunId && isTaskLinkAuthorized(linkId, { taskRunId: params.taskRunId }))
    }
    if (
      route === "/api/runs/:runId" ||
      route === "/api/runs/:runId/stream" ||
      route === "/api/runs/:runId/live"
    ) {
      return Boolean(params.runId && isTaskLinkAuthorized(linkId, { runId: params.runId }))
    }
    if (route === "/artifacts/*") {
      const rel = String(params["*"] ?? "").replace(/^\/+/, "")
      const runId = rel.split("/")[0]
      return Boolean(runId && isTaskLinkAuthorized(linkId, { runId }))
    }
    return false
  }

  app.addHook("preHandler", async (request, reply) => {
    const header = request.headers.authorization
    const route = request.routeOptions.url
    if (route === "/mcp/browser") {
      // /mcp/browser handles OAuth 2.1 tokens, workspace agent grants, and RFC 9728 WWW-Authenticate challenges itself.
      const user = resolveUser(getSessionToken(request))
      ;(request as FastifyRequest & { authUser?: AuthUser | null }).authUser = user
      return
    }
    if (header?.startsWith("Bearer ")) {
      const grant = resolveGrant(header.slice(7))
      if (!grant) return reply.code(401).send({ message: "Expired or revoked grant" })
      const project = (request.params as { projectId?: string }).projectId
      if (isMcpRoute(route)) {
        if (project && project !== grant.projectId) {
          return reply.code(403).send({ message: "Outside agent grant" })
        }
        agents.set(request, grant)
        return
      }
      if (grant.scope === "published") {
        if (
          (request.method === "GET" && route === "/api/mcp/tools") ||
          (request.method === "POST" && route === "/api/test-cases/:testCaseId/invoke")
        ) {
          agents.set(request, grant)
          return
        }
        return reply.code(403).send({ message: "Published calls only" })
      }
      if (grant.scope === "workspace") {
        const globalAllowed =
          (request.method === "GET" &&
            ["/api/ready", "/api/sdk/script-dts", "/api/mcp/tools", "/api/settings/capabilities", "/api/settings/ssh-hosts"].includes(route ?? "")) ||
          (request.method === "POST" && route === "/api/test-cases/:testCaseId/invoke")
        const isAccessRoute =
          route === "/api/projects/:projectId/access" || route === "/api/projects/:projectId/access/:id"
        const projectAllowed =
          Boolean(route?.startsWith("/api/projects/:projectId/")) && project === grant.projectId && !isAccessRoute
        if (!globalAllowed && !projectAllowed) {
          return reply.code(403).send({ message: "Outside workspace agent grant" })
        }
        agents.set(request, grant)
        return
      }
      const read =
        request.method === "GET" &&
        ["/api/projects/:projectId/automations", "/api/projects/:projectId/diagnostics/:id"].includes(route ?? "")
      const schedule =
        request.method === "POST" && grant.scope === "operate" && route === "/api/projects/:projectId/plans/:id"
      const propose =
        request.method === "POST" &&
        grant.scope === "propose" &&
        route === "/api/projects/:projectId/cases/:caseId/proposals"
      if (
        !(request.method === "GET" && route === "/api/ready") &&
        (project !== grant.projectId || !(read || schedule || propose))
      ) {
        return reply.code(403).send({ message: "Outside agent grant" })
      }
      agents.set(request, grant)
      return
    }
    const user = resolveUser(getSessionToken(request))
    ;(request as FastifyRequest & { authUser?: AuthUser | null }).authUser = user

    const url = request.raw.url ?? ""
    const urlPath = url.split("?")[0] ?? url
    if (
      !authEnabled &&
      (allowInsecureNoAuth || isLocalDirectRequest(request) || isOAuthRoute(urlPath) || isBrowserLiveRoute(urlPath))
    )
      return
    if (
      request.routeOptions.url !== "/artifacts/*" &&
      !isMcpRoute(request.routeOptions.url) &&
      !isBrowserLiveRoute(urlPath) &&
      !isOAuthRoute(urlPath) &&
      (!url.startsWith("/api/") || isPublicApi(urlPath))
    )
      return
    if (isAuthorizedByTaskLink(request, route)) return
    if (user) {
      if (authEnabled && isAdminOnlyRoute(request.method, route) && user.role !== "admin") {
        return reply.code(403).send({ message: "Administrator privileges required" })
      }
      return
    }

    return reply.code(401).send({ message: "Authentication required" })
  })
}
