import { existsSync } from "node:fs"
import { join } from "node:path"
import { dataDir } from "../services/common.js"
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { authEnabled, clearSessionCookie, getRequestUser, llmScope, setSessionCookie } from "../auth.js"
import { store } from "../store.js"

const LOGIN_RATE_LIMIT = 10
const LOGIN_RATE_WINDOW_MS = 60_000
const loginFailuresByIp = new Map<string, number[]>()

const loginClientIp = (request: { headers: Record<string, string | string[] | undefined>; ip: string; socket: { remoteAddress?: string } }) => {
  const remote = request.socket.remoteAddress || request.ip || "?"
  const isLoopback = remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1"
  if (isLoopback) {
    const cf = request.headers["cf-connecting-ip"]
    const xff = request.headers["x-forwarded-for"]
    const raw = typeof cf === "string" ? cf : typeof xff === "string" ? xff.split(",")[0] : undefined
    if (raw?.trim()) return raw.trim()
  }
  return remote
}

export async function authRoutes(app: FastifyInstance) {
  app.get("/auth/session", async (request) => ({
    data: {
      authEnabled,
      llmScope,
      user: getRequestUser(request),
      legacyDatabasePresent: (!authEnabled || !!getRequestUser(request)) && existsSync(join(dataDir, "autovis.db")),
    },
  }))

  app.post("/auth/login", async (request, reply) => {
    const ip = loginClientIp(request)
    const nowMs = Date.now()
    const recent = (loginFailuresByIp.get(ip) ?? []).filter((ts) => nowMs - ts < LOGIN_RATE_WINDOW_MS)
    if (recent.length >= LOGIN_RATE_LIMIT) {
      loginFailuresByIp.set(ip, recent)
      reply.code(429)
      return { message: "Too many failed login attempts. Please wait a minute and try again." }
    }

    const body = z.object({
      username: z.string().min(1),
      password: z.string().min(1),
    }).parse(request.body)

    const result = store.login(body.username, body.password)
    if (!result) {
      recent.push(nowMs)
      loginFailuresByIp.set(ip, recent)
      reply.code(401)
      return { message: "Invalid username or password" }
    }

    loginFailuresByIp.delete(ip)
    setSessionCookie(reply, result.token, request)
    return {
      data: {
        authEnabled,
        llmScope,
        user: result.user,
        legacyDatabasePresent: existsSync(join(dataDir, "autovis.db")),
      },
    }
  })

  app.post("/auth/logout", async (request, reply) => {
    store.logout(request)
    clearSessionCookie(reply, request)
    return { data: true }
  })
}
