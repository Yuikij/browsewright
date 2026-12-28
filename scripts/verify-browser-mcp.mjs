import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { spawn } from "node:child_process"
import { createServer as createNetServer } from "node:net"
import { createServer as createHttpServer } from "node:http"

const getFreePort = () =>
  new Promise((resolvePort, reject) => {
    const s = createNetServer()
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address()
      const port = typeof addr === "object" && addr ? addr.port : 0
      s.close((err) => (err ? reject(err) : resolvePort(port)))
    })
    s.once("error", reject)
  })

const waitForReady = async (baseUrl, timeoutMs = 20_000) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/ready`, { signal: AbortSignal.timeout(2_000) })
      if (res.ok) return
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error(`Server did not become ready at ${baseUrl}`)
}

const base64UrlSha256 = (s) => createHash("sha256").update(s).digest("base64url")

const parseMcpJson = async (res) => {
  const text = await res.text()
  const ct = res.headers.get("content-type") ?? ""
  if (ct.includes("text/event-stream")) {
    const dataLine = text
      .split(/\r?\n/)
      .find((line) => line.startsWith("data:"))
    if (!dataLine) throw new Error(`No data line in SSE response: ${text.slice(0, 300)}`)
    return JSON.parse(dataLine.slice(5).trim())
  }
  return JSON.parse(text)
}

const run = async () => {
  const port = await getFreePort()
  const fixturePort = await getFreePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const dataDir = mkdtempSync(join(tmpdir(), "bw-bmcp-verify-"))
  const serverEntry = resolve("apps/server/dist/index.js")

  // Local test HTML server so we don't depend on external internet
  const fixtureServer = createHttpServer((req, res) => {
    const cookieHeader = req.headers.cookie ?? ""
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
    res.end(`<!doctype html><html><head><title>BW Test Page</title></head>
      <body style="font-family:sans-serif;padding:40px">
        <h1>Hello Browsewright</h1>
        <p>Live Browser MCP verification fixture.</p>
        <div id="cookie">COOKIE:${cookieHeader}</div>
        <input id="name" placeholder="Your name" />
        <button id="btn" onclick="document.getElementById('out').textContent='Hi '+document.getElementById('name').value">Greet</button>
        <div id="out"></div>
        <input id="fileInput" type="file" multiple aria-label="Upload files" onchange="document.getElementById('uploaded').textContent='UPLOADED:'+Array.from(this.files).map(f=>f.name+':'+f.size).join(',')" />
        <div id="uploaded"></div>
        <div style="height:2000px">Scroll area</div>
      </body></html>`)
  })
  await new Promise((r) => fixtureServer.listen(fixturePort, "127.0.0.1", r))
  const fixtureUrl = `http://127.0.0.1:${fixturePort}/`

  const child = spawn(process.execPath, [serverEntry], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      APP_ORIGIN: baseUrl,
      DATA_DIR: dataDir,
      HEADLESS: "true",
      BROWSEWRIGHT_AUTH_ENABLED: "false",
    },
    stdio: ["ignore", "pipe", "pipe"],
  })

  let serverLogs = ""
  child.stdout.on("data", (d) => (serverLogs += d.toString("utf8")))
  child.stderr.on("data", (d) => (serverLogs += d.toString("utf8")))

  try {
    await waitForReady(baseUrl)
    console.log("1. Server ready at", baseUrl)

    // --- Metadata (direct + forwarded tunnel headers) ---
    const asMeta = await (await fetch(`${baseUrl}/.well-known/oauth-authorization-server`)).json()
    assert.equal(asMeta.issuer, baseUrl)
    assert.equal(asMeta.authorization_endpoint, `${baseUrl}/oauth/authorize`)
    assert.ok(asMeta.code_challenge_methods_supported.includes("S256"))

    const prMetaTunnel = await (
      await fetch(`${baseUrl}/.well-known/oauth-protected-resource/mcp/browser`, {
        headers: {
          "x-forwarded-proto": "https",
          "x-forwarded-host": "demo.trycloudflare.com",
        },
      })
    ).json()
    assert.equal(prMetaTunnel.resource, "https://demo.trycloudflare.com/mcp/browser")
    assert.deepEqual(prMetaTunnel.authorization_servers, ["https://demo.trycloudflare.com"])
    console.log("2. OAuth metadata (local + forwarded tunnel) OK")

    // --- Unauthenticated /mcp/browser returns 401 challenge ---
    const unauthRes = await fetch(`${baseUrl}/mcp/browser`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    })
    assert.equal(unauthRes.status, 401)
    const wwwAuth = unauthRes.headers.get("www-authenticate") ?? ""
    assert.ok(wwwAuth.includes("resource_metadata="), `Expected resource_metadata in WWW-Authenticate, got: ${wwwAuth}`)
    console.log("3. Unauthenticated challenge (401 + WWW-Authenticate) OK")

    // --- Full OAuth 2.1 + PKCE S256 + Pairing Code Flow ---
    const redirectUri = "https://chatgpt.com/connector_platform_oauth_redirect"
    const regRes = await fetch(`${baseUrl}/oauth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_name: "VerifyBot", redirect_uris: [redirectUri] }),
    })
    assert.equal(regRes.status, 201)
    const client = await regRes.json()
    assert.ok(client.client_id.startsWith("bw_client_"))

    const pairRes = await (await fetch(`${baseUrl}/api/browser-mcp/pairing`, { method: "POST" })).json()
    const pairingCode = pairRes.data.formattedCode
    assert.match(pairingCode, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/)

    const verifier = randomBytes(32).toString("base64url")
    const challenge = base64UrlSha256(verifier)
    const authUrl = new URL(`${baseUrl}/oauth/authorize`)
    authUrl.searchParams.set("response_type", "code")
    authUrl.searchParams.set("client_id", client.client_id)
    authUrl.searchParams.set("redirect_uri", redirectUri)
    authUrl.searchParams.set("code_challenge", challenge)
    authUrl.searchParams.set("code_challenge_method", "S256")
    authUrl.searchParams.set("state", "xyz123")
    const consentHtml = await (await fetch(authUrl)).text()
    const reqIdMatch = consentHtml.match(/name="request_id" value="([^"]+)"/)
    assert.ok(reqIdMatch, "request_id hidden input missing on consent page")

    const postAuthRes = await fetch(`${baseUrl}/oauth/authorize`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        request_id: reqIdMatch[1],
        pairing_code: pairingCode,
      }).toString(),
    })
    assert.equal(postAuthRes.status, 302)
    const loc = new URL(postAuthRes.headers.get("location"))
    assert.equal(loc.searchParams.get("state"), "xyz123")
    const authCode = loc.searchParams.get("code")
    assert.ok(authCode?.startsWith("bw_code_"))

    const tokRes = await fetch(`${baseUrl}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: authCode,
        code_verifier: verifier,
        client_id: client.client_id,
        redirect_uri: redirectUri,
      }).toString(),
    })
    assert.equal(tokRes.status, 200)
    const tokens = await tokRes.json()
    assert.ok(tokens.access_token.startsWith("bw_at_"))
    assert.ok(tokens.refresh_token.startsWith("bw_rt_"))

    // Refresh rotation
    const refreshRes = await fetch(`${baseUrl}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
        client_id: client.client_id,
      }).toString(),
    })
    assert.equal(refreshRes.status, 200)
    const rotated = await refreshRes.json()
    assert.ok(rotated.access_token.startsWith("bw_at_"))
    const oldRefreshReuse = await fetch(`${baseUrl}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
        client_id: client.client_id,
      }).toString(),
    })
    assert.equal(oldRefreshReuse.status, 400)
    const bearer = `Bearer ${rotated.access_token}`
    console.log("4. OAuth 2.1 flow + PKCE + refresh rotation OK")

    const mcpCall = async (id, method, params = {}) => {
      const res = await fetch(`${baseUrl}/mcp/browser`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: bearer,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      })
      assert.equal(res.status, 200, `MCP ${method} failed with HTTP ${res.status}`)
      return parseMcpJson(res)
    }

    // --- MCP Initialize & Tools List ---
    const init = await mcpCall(1, "initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "verify-script", version: "1.0.0" },
    })
    assert.ok(init.result?.instructions?.includes("Browsewright Live View"))

    const list = await mcpCall(2, "tools/list")
    const tools = list.result?.tools ?? []
    const toolNames = new Set(tools.map((t) => t.name))
    console.log(`5. MCP tools/list returned ${tools.length} tools`)
    for (const required of [
      "list_pages",
      "new_page",
      "navigate_page",
      "take_snapshot",
      "take_screenshot",
      "click",
      "fill",
      "emulate",
      "resize_page",
      "list_network_requests",
      "get_network_request",
      "list_console_messages",
      "performance_start_trace",
      "performance_stop_trace",
      "get_live_view_url",
      "list_auth_profiles",
      "use_auth_profile",
      "stage_upload_file",
    ]) {
      assert.ok(toolNames.has(required), `Missing required tool: ${required}`)
    }
    const snapTool = tools.find((t) => t.name === "take_snapshot")
    const shotTool = tools.find((t) => t.name === "take_screenshot")
    const listProfilesTool = tools.find((t) => t.name === "list_auth_profiles")
    assert.equal(snapTool.annotations?.readOnlyHint, true)
    assert.equal(shotTool.annotations?.readOnlyHint, true)
    assert.equal(listProfilesTool.annotations?.readOnlyHint, true)

    // --- List pages to grab pageId (required by chrome-devtools-mcp 1.17+) ---
    const pagesRes = await mcpCall(21, "tools/call", { name: "list_pages", arguments: {} })
    const pagesText = (pagesRes.result?.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n")
    assert.ok(!pagesRes.result?.isError, `list_pages error: ${pagesText}`)
    const pageIdMatch = pagesText.match(/^(\d+):/m)
    assert.ok(pageIdMatch, `Could not parse pageId from list_pages output:\n${pagesText}`)
    const pageId = Number(pageIdMatch[1])
    console.log(`5b. list_pages OK (pageId=${pageId})`)

    // --- Navigate & verify Live View URL injection ---
    const nav = await mcpCall(3, "tools/call", {
      name: "navigate_page",
      arguments: { pageId, type: "url", url: fixtureUrl },
    })
    const navText = (nav.result?.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n")
    assert.ok(!nav.result?.isError, `navigate_page error: ${navText}`)
    const liveMatch = navText.match(/\[Browsewright Live View: (http:\/\/[^\]]+\/live\/(live_[A-Za-z0-9_-]+))\]/)
    assert.ok(liveMatch, `Expected Live View URL in navigate_page result, got:\n${navText}`)
    const liveUrl = liveMatch[1]
    const liveToken = liveMatch[2]
    console.log("6. navigate_page + Live View URL injection OK:", liveUrl)

    // --- Snapshot ---
    const snap = await mcpCall(4, "tools/call", { name: "take_snapshot", arguments: { pageId } })
    const snapText = (snap.result?.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n")
    assert.ok(!snap.result?.isError, `take_snapshot error: ${snapText}`)
    assert.ok(snapText.includes("Hello Browsewright"), `Snapshot missing fixture text: ${snapText.slice(0, 300)}`)
    console.log("7. take_snapshot OK")

    // --- Screenshot (image content block preserved!) ---
    const shot = await mcpCall(5, "tools/call", { name: "take_screenshot", arguments: { pageId } })
    const imgBlock = (shot.result?.content ?? []).find((c) => c.type === "image")
    assert.ok(imgBlock && imgBlock.data && imgBlock.mimeType?.startsWith("image/"), "Missing native image block in take_screenshot")
    console.log(`8. take_screenshot OK (${imgBlock.mimeType}, ~${Math.round((imgBlock.data.length * 3) / 4)} bytes)`)

    // --- Emulate / resize ---
    const resize = await mcpCall(6, "tools/call", {
      name: "resize_page",
      arguments: { pageId, width: 390, height: 844 },
    })
    assert.ok(!resize.result?.isError, `resize_page failed: ${JSON.stringify(resize.result)}`)
    console.log("9. resize_page (mobile viewport) OK")

    // --- Path confinement ---
    const escape = await mcpCall(7, "tools/call", {
      name: "take_screenshot",
      arguments: { pageId, filePath: "../escape.png" },
    })
    const escapeText = (escape.result?.content ?? []).map((c) => c.text ?? "").join("\n")
    assert.equal(escape.result?.isError, true)
    assert.ok(escapeText.includes("BROWSER_DENIED"), `Expected BROWSER_DENIED, got: ${escapeText}`)
    console.log("10. Path confinement (BROWSER_DENIED) OK")

    // --- File upload: stage_upload_file + allowedReadRoots + sensitive file block ---
    const snapForUpload = await mcpCall(71, "tools/call", { name: "take_snapshot", arguments: { pageId } })
    const snapForUploadText = (snapForUpload.result?.content ?? []).map((c) => c.text ?? "").join("\n")
    const uploadUidMatch = snapForUploadText.match(/uid=(\S+)\s+(?:button\s+"Choose File"|generic[^\n]*Upload|textbox[^\n]*Upload|[^\n]*Upload files)/i)
      ?? snapForUploadText.match(/uid=(\S+)[^\n]*Choose File/i)
    assert.ok(uploadUidMatch, `Could not locate file input uid in snapshot:\n${snapForUploadText}`)
    const uploadUid = uploadUidMatch[1]

    const staged = await mcpCall(72, "tools/call", {
      name: "stage_upload_file",
      arguments: {
        fileName: "hello.txt",
        base64: Buffer.from("hello world").toString("base64"),
      },
    })
    const stagedText = (staged.result?.content ?? []).map((c) => c.text ?? "").join("\n")
    assert.ok(!staged.result?.isError, `stage_upload_file failed: ${stagedText}`)
    const stagedJson = JSON.parse(stagedText)
    assert.equal(stagedJson.fileName, "hello.txt")
    assert.equal(stagedJson.bytes, 11)

    const uploadStaged = await mcpCall(73, "tools/call", {
      name: "upload_file",
      arguments: { pageId, uid: uploadUid, filePaths: [stagedJson.filePath], includeSnapshot: true },
    })
    const uploadStagedText = (uploadStaged.result?.content ?? []).map((c) => c.text ?? "").join("\n")
    assert.ok(!uploadStaged.result?.isError, `upload_file (staged) failed: ${uploadStagedText}`)
    const afterStagedSnap = await mcpCall(74, "tools/call", { name: "take_snapshot", arguments: { pageId } })
    const afterStagedText = (afterStagedSnap.result?.content ?? []).map((c) => c.text ?? "").join("\n")
    assert.ok(afterStagedText.includes("UPLOADED:hello.txt:11"), `Expected UPLOADED:hello.txt:11, got:\n${afterStagedText}`)
    console.log("10b. stage_upload_file -> upload_file (hello.txt:11) OK")

    const externalDir = mkdtempSync(join(tmpdir(), "bw-bmcp-ext-"))
    try {
      const samplePath = join(externalDir, "sample.txt")
      const envPath = join(externalDir, ".env")
      writeFileSync(samplePath, "from-workspace")
      writeFileSync(envPath, "SECRET=top")

      // Denied before configuring allowedReadRoots
      const deniedBefore = await mcpCall(75, "tools/call", {
        name: "upload_file",
        arguments: { pageId, uid: uploadUid, filePaths: [samplePath] },
      })
      const deniedBeforeText = (deniedBefore.result?.content ?? []).map((c) => c.text ?? "").join("\n")
      assert.equal(deniedBefore.result?.isError, true)
      assert.ok(deniedBeforeText.includes("BROWSER_DENIED"), `Expected BROWSER_DENIED before config, got: ${deniedBeforeText}`)

      // Configure allowedReadRoots dynamically (tests MCP roots/list_changed sync)
      const cfgRes = await fetch(`${baseUrl}/api/browser-mcp/config`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ allowedReadRoots: [externalDir] }),
      })
      assert.equal(cfgRes.status, 200, `Failed to update allowedReadRoots: HTTP ${cfgRes.status}`)

      const uploadExt = await mcpCall(76, "tools/call", {
        name: "upload_file",
        arguments: { pageId, uid: uploadUid, filePaths: [samplePath] },
      })
      const uploadExtText = (uploadExt.result?.content ?? []).map((c) => c.text ?? "").join("\n")
      assert.ok(!uploadExt.result?.isError, `upload_file (allowedReadRoots) failed: ${uploadExtText}`)
      const afterExtSnap = await mcpCall(77, "tools/call", { name: "take_snapshot", arguments: { pageId } })
      const afterExtText = (afterExtSnap.result?.content ?? []).map((c) => c.text ?? "").join("\n")
      assert.ok(afterExtText.includes("UPLOADED:sample.txt:14"), `Expected UPLOADED:sample.txt:14, got:\n${afterExtText}`)

      // .env inside allowedReadRoots must still be denied
      const deniedEnv = await mcpCall(78, "tools/call", {
        name: "upload_file",
        arguments: { pageId, uid: uploadUid, filePaths: [envPath] },
      })
      const deniedEnvText = (deniedEnv.result?.content ?? []).map((c) => c.text ?? "").join("\n")
      assert.equal(deniedEnv.result?.isError, true)
      assert.ok(deniedEnvText.includes("BROWSER_DENIED"), `Expected BROWSER_DENIED for .env, got: ${deniedEnvText}`)
      console.log("10c. allowedReadRoots direct upload (sample.txt:14) + .env block OK")
    } finally {
      rmSync(externalDir, { recursive: true, force: true })
    }

    // --- Live View HTTP + Binary JPEG WS + Control WS ---
    const liveInfo = await (await fetch(`${baseUrl}/api/browser-live/${liveToken}`)).json()
    assert.equal(liveInfo.data.status, "live")
    assert.ok(liveInfo.data.pages.length >= 1)
    assert.ok(liveInfo.data.recentActions.length >= 1)

    const wsBase = baseUrl.replace(/^http/, "ws")
    await new Promise((resolveWs, rejectWs) => {
      const ws = new WebSocket(`${wsBase}/api/browser-live/${liveToken}/stream`)
      ws.binaryType = "arraybuffer"
      const timeout = setTimeout(() => {
        ws.close()
        rejectWs(new Error("Timed out waiting for JPEG frame on live stream WS"))
      }, 10_000)
      ws.addEventListener("message", (event) => {
        if (event.data instanceof ArrayBuffer) {
          const bytes = new Uint8Array(event.data)
          if (bytes.length > 100 && bytes[0] === 0xff && bytes[1] === 0xd8) {
            clearTimeout(timeout)
            ws.close()
            console.log(`11. Live stream WS received JPEG frame (${bytes.length} bytes) OK`)
            resolveWs()
          }
        }
      })
      ws.addEventListener("error", (err) => {
        clearTimeout(timeout)
        rejectWs(err)
      })
    })

    // Control WS test
    await new Promise((resolveCtrl, rejectCtrl) => {
      const ws = new WebSocket(`${wsBase}/api/browser-live/${liveToken}/control`)
      const timeout = setTimeout(() => {
        ws.close()
        rejectCtrl(new Error("Timed out waiting for control WS state echo"))
      }, 8_000)
      ws.addEventListener("open", () => {
        ws.send(JSON.stringify({ type: "scroll", deltaY: 120 }))
      })
      ws.addEventListener("message", (event) => {
        const msg = JSON.parse(String(event.data))
        if (msg.type === "error") {
          clearTimeout(timeout)
          ws.close()
          rejectCtrl(new Error(`Control WS error: ${msg.message}`))
        } else if (msg.type === "state") {
          clearTimeout(timeout)
          ws.close()
          console.log("12. Live control WS (scroll takeover) OK")
          resolveCtrl()
        }
      })
    })

    // Take Over mutex + paste insertText test
    const ctrlWs = new WebSocket(`${wsBase}/api/browser-live/${liveToken}/control`)
    await new Promise((resolveOpen, rejectOpen) => {
      ctrlWs.addEventListener("open", resolveOpen)
      ctrlWs.addEventListener("error", rejectOpen)
    })
    const waitState = () =>
      new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error("Timed out waiting for takeover state")), 6_000)
        const onMsg = (ev) => {
          const msg = JSON.parse(String(ev.data))
          if (msg.type === "state") {
            clearTimeout(t)
            ctrlWs.removeEventListener("message", onMsg)
            res(msg.data)
          }
        }
        ctrlWs.addEventListener("message", onMsg)
      })
    const stOnPromise = waitState()
    ctrlWs.send(JSON.stringify({ type: "takeover", active: true }))
    const stOn = await stOnPromise
    assert.equal(stOn.takeoverActive, true, "takeoverActive must be true while held")

    const blockedClick = await mcpCall(77, "tools/call", {
      name: "click",
      arguments: { pageId, uid: "nonexistent" },
    })
    const blockedText = (blockedClick.result?.content ?? []).map((c) => c.text ?? "").join("\n")
    assert.equal(blockedClick.result?.isError, true)
    assert.ok(blockedText.includes("Human Take Over is active"), `Expected takeover mutex error, got: ${blockedText}`)

    const stOffPromise = waitState()
    ctrlWs.send(JSON.stringify({ type: "takeover", active: false }))
    const stOff = await stOffPromise
    assert.equal(stOff.takeoverActive, false, "takeoverActive must clear on release")
    ctrlWs.close()
    console.log("12b. Live Take Over mutex (blocks mutating MCP tool, releases cleanly) OK")

    // --- Multi-Account Switching (list_auth_profiles + use_auth_profile) ---
    const projectsRes = await (await fetch(`${baseUrl}/api/projects`)).json()
    const projectId =
      projectsRes.data?.[0]?.id ??
      (
        await (
          await fetch(`${baseUrl}/api/projects`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: "MCP Verify", description: "temp", testBaseUrl: fixtureUrl }),
          })
        ).json()
      ).data.id

    const seedProfile = async (name, cookieVal) => {
      const created = await (
        await fetch(`${baseUrl}/api/projects/${encodeURIComponent(projectId)}/auth-profiles`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name, url: fixtureUrl, usePersistentProfile: true }),
        })
      ).json()
      const profileId = created.data.id
      const storageStateJson = JSON.stringify({
        cookies: [
          {
            name: "bw_acct",
            value: cookieVal,
            domain: "127.0.0.1",
            path: "/",
            httpOnly: false,
            secure: false,
            sameSite: "Lax",
          },
        ],
        origins: [],
      })
      const imp = await fetch(`${baseUrl}/api/auth-profiles/${encodeURIComponent(profileId)}/import`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projectId, storageStateJson, url: fixtureUrl, postLoginUrl: fixtureUrl }),
      })
      assert.equal(imp.status, 200, `Import state failed for ${name}`)
      return profileId
    }

    await seedProfile("Account A", "alice")
    await seedProfile("Account B", "bob")

    const listProfilesRes = await mcpCall(8, "tools/call", {
      name: "list_auth_profiles",
      arguments: { projectId },
    })
    const listProfilesText = (listProfilesRes.result?.content ?? []).map((c) => c.text ?? "").join("\n")
    assert.ok(!listProfilesRes.result?.isError, `list_auth_profiles error: ${listProfilesText}`)
    assert.ok(!listProfilesText.includes("storageStateJson"), "list_auth_profiles leaked storageStateJson!")
    assert.ok(!listProfilesText.includes("alice"), "list_auth_profiles leaked cookie value!")
    const listProfilesJson = JSON.parse(listProfilesText)
    assert.ok(listProfilesJson.profiles.some((p) => p.name === "Account A"))
    assert.ok(listProfilesJson.profiles.some((p) => p.name === "Account B"))
    console.log("13. list_auth_profiles (safe metadata, no cookie leak) OK")

    // Switch to Account A
    const switchA = await mcpCall(9, "tools/call", {
      name: "use_auth_profile",
      arguments: { name: "Account A" },
    })
    const switchAText = (switchA.result?.content ?? []).map((c) => c.text ?? "").join("\n")
    assert.ok(!switchA.result?.isError, `use_auth_profile Account A failed: ${switchAText}`)
    const liveMatchA = switchAText.match(/\/live\/(live_[A-Za-z0-9_-]+)/)
    assert.ok(liveMatchA, `Missing liveToken after Account A switch: ${switchAText}`)
    const tokenA = liveMatchA[1]
    assert.equal(tokenA, liveToken, "Expected Account A switch to keep the exact same liveToken!")

    const pagesA = await mcpCall(10, "tools/call", { name: "list_pages", arguments: {} })
    const pageIdA = Number((pagesA.result?.content?.[0]?.text ?? "").match(/^(\d+):/m)?.[1])
    const snapA = await mcpCall(11, "tools/call", { name: "take_snapshot", arguments: { pageId: pageIdA } })
    const snapAText = (snapA.result?.content ?? []).map((c) => c.text ?? "").join("\n")
    assert.ok(snapAText.includes("COOKIE:bw_acct=alice"), `Expected alice cookie in snapshot A, got: ${snapAText.slice(0, 400)}`)
    console.log("14. use_auth_profile Account A (bw_acct=alice, same liveToken) OK")

    // Open persistent /events and /stream WS BEFORE switching to Account B
    const eventsSawEnded = { value: false }
    let sawAccountBState = false
    let eventsWs
    let streamWs
    let framesAfterSwitch = 0
    let switchStarted = false

    await new Promise((resolveOpen) => {
      eventsWs = new WebSocket(`${wsBase}/api/browser-live/${tokenA}/events`)
      eventsWs.addEventListener("message", (ev) => {
        const msg = JSON.parse(String(ev.data))
        if (msg.type === "ended") eventsSawEnded.value = true
        if (msg.type === "state" && msg.data?.activeAuthProfile?.name === "Account B" && msg.data?.status === "live") {
          sawAccountBState = true
        }
      })
      eventsWs.addEventListener("open", () => resolveOpen())
    })
    await new Promise((resolveOpen) => {
      streamWs = new WebSocket(`${wsBase}/api/browser-live/${tokenA}/stream`)
      streamWs.binaryType = "arraybuffer"
      streamWs.addEventListener("message", (ev) => {
        if (switchStarted && ev.data instanceof ArrayBuffer) {
          const bytes = new Uint8Array(ev.data)
          if (bytes.length > 100 && bytes[0] === 0xff && bytes[1] === 0xd8) {
            framesAfterSwitch++
          }
        }
      })
      streamWs.addEventListener("open", () => resolveOpen())
    })

    // Switch to Account B while viewers remain connected!
    switchStarted = true
    const switchB = await mcpCall(12, "tools/call", {
      name: "use_auth_profile",
      arguments: { name: "Account B" },
    })
    const switchBText = (switchB.result?.content ?? []).map((c) => c.text ?? "").join("\n")
    assert.ok(!switchB.result?.isError, `use_auth_profile Account B failed: ${switchBText}`)
    const liveMatchB = switchBText.match(/\/live\/(live_[A-Za-z0-9_-]+)/)
    assert.ok(liveMatchB && liveMatchB[1] === tokenA, "Expected Account B switch to preserve liveToken!")

    // Wait briefly for state event and JPEG frame to arrive
    const frameDeadline = Date.now() + 8_000
    while (Date.now() < frameDeadline && (!sawAccountBState || framesAfterSwitch === 0)) {
      await new Promise((r) => setTimeout(r, 150))
    }
    eventsWs.close()
    streamWs.close()
    assert.equal(eventsSawEnded.value, false, "events WS must NOT emit 'ended' during profile switch!")
    assert.equal(sawAccountBState, true, "events WS did not receive Account B live state!")
    assert.ok(framesAfterSwitch > 0, "stream WS did not receive a fresh JPEG frame after switching to Account B!")

    const pagesB = await mcpCall(13, "tools/call", { name: "list_pages", arguments: {} })
    const pageIdB = Number((pagesB.result?.content?.[0]?.text ?? "").match(/^(\d+):/m)?.[1])
    const snapB = await mcpCall(14, "tools/call", { name: "take_snapshot", arguments: { pageId: pageIdB } })
    const snapBText = (snapB.result?.content ?? []).map((c) => c.text ?? "").join("\n")
    assert.ok(snapBText.includes("COOKIE:bw_acct=bob"), `Expected bob cookie in snapshot B, got: ${snapBText.slice(0, 400)}`)
    assert.ok(!snapBText.includes("bw_acct=alice"), "Snapshot B still contains Account A cookie!")
    console.log(`15. use_auth_profile Account B (bw_acct=bob, same liveToken, ${framesAfterSwitch} fresh frames, no WS ended) OK`)

    // Reset to default anonymous profile
    const switchDefault = await mcpCall(15, "tools/call", {
      name: "use_auth_profile",
      arguments: { authProfileId: null },
    })
    assert.ok(!switchDefault.result?.isError, `Reset to default profile failed: ${JSON.stringify(switchDefault.result)}`)
    const resetInfo = await (await fetch(`${baseUrl}/api/browser-live/${tokenA}`)).json()
    assert.equal(resetInfo.data.activeAuthProfile, null)
    console.log("16. use_auth_profile reset to default OK")

    // --- Stop session & verify 404 ---
    const stopRes = await fetch(`${baseUrl}/api/browser-mcp/stop`, { method: "POST" })
    assert.equal(stopRes.status, 200)
    const afterStop = await fetch(`${baseUrl}/api/browser-live/${liveToken}`)
    assert.equal(afterStop.status, 404)
    console.log("17. Stop session & live token invalidation OK")

    console.log("\nALL VERIFICATION CHECKS PASSED!")
  } finally {
    child.kill("SIGTERM")
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise((r) => child.once("exit", r))
    }
    fixtureServer.close()
    try {
      rmSync(dataDir, { recursive: true, force: true })
    } catch {
      // Windows may briefly hold locks on SQLite/Chrome profile after SIGTERM
    }
    if (process.exitCode && process.exitCode !== 0) {
      console.error("\n--- Server Logs ---\n", serverLogs)
    }
  }
}

run().catch((err) => {
  console.error("\nVERIFICATION FAILED:", err)
  process.exitCode = 1
})
