import assert from "node:assert/strict"
import { createServer } from "node:http"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import {
  BrowserMcpError,
  confineArguments,
  normalizeReadRoots,
  pathNotes,
} from "../apps/server/dist/services/browser-mcp-policy.js"
import {
  assertPublicStageUrl,
  isPrivateOrReservedIp,
  MAX_STAGE_FILE_BYTES,
  sanitizeStageFileName,
  stageUploadFile,
} from "../apps/server/dist/services/browser-mcp-stage.js"

const uploadSchema = {
  type: "object",
  properties: {
    uid: { type: "string" },
    filePaths: { type: "array", items: { type: "string" } },
  },
}

const screenshotSchema = {
  type: "object",
  properties: {
    pageId: { type: "number" },
    filePath: { type: "string" },
  },
}

function withTempWorkspace(fn) {
  const root = mkdtempSync(join(tmpdir(), "bw-file-policy-"))
  try {
    return fn(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test("normalizeReadRoots rejects filesystem roots and deduplicates", () => {
  const rootToReject = process.platform === "win32" ? "C:\\" : "/"
  assert.throws(
    () => normalizeReadRoots([rootToReject]),
    (err) => err instanceof BrowserMcpError && err.code === "BROWSER_CONFIG",
  )

  withTempWorkspace((dir) => {
    const sub = join(dir, "assets")
    mkdirSync(sub)
    const normalized = normalizeReadRoots([sub, `  ${sub}  `, ""])
    assert.equal(normalized.length, 1)
  })
})

test("writablePath keeps screenshot outputs strictly inside scratchDir", () => {
  withTempWorkspace((base) => {
    const scratch = join(base, "scratch")
    const allowed = join(base, "allowed")
    mkdirSync(scratch, { recursive: true })
    mkdirSync(allowed, { recursive: true })

    const ok = confineArguments(
      scratch,
      screenshotSchema,
      { pageId: 1, filePath: "shots/ok.png" },
      { allowedReadRoots: [allowed] },
      "take_screenshot",
    )
    assert.ok(String(ok.filePath).endsWith(join("shots", "ok.png")))

    assert.throws(
      () => confineArguments(scratch, screenshotSchema, { pageId: 1, filePath: "../escape.png" }),
      /BROWSER_DENIED/,
    )
    assert.throws(
      () =>
        confineArguments(
          scratch,
          screenshotSchema,
          { pageId: 1, filePath: join(allowed, "outside.png") },
          { allowedReadRoots: [allowed] },
          "take_screenshot",
        ),
      /BROWSER_DENIED/,
    )
  })
})

test("upload_file read policy enforces scratchDir, allowedReadRoots, excludedDirs, and sensitive files", () => {
  withTempWorkspace((base) => {
    const dataDir = join(base, "data")
    const scratch = join(dataDir, "browser-mcp-scratch")
    const external = join(base, "external")
    mkdirSync(scratch, { recursive: true })
    mkdirSync(external, { recursive: true })
    mkdirSync(join(external, ".ssh"), { recursive: true })
    mkdirSync(join(external, ".git"), { recursive: true })

    const scratchFile = join(scratch, "local.txt")
    const externalFile = join(external, "sample.txt")
    const envFile = join(external, ".env")
    const envExample = join(external, ".env.example")
    const sshKey = join(external, ".ssh", "id_rsa")
    const pemFile = join(external, "cert.pem")
    const credFile = join(external, "credentials.json")
    const gitConfig = join(external, ".git", "config")
    const dbFile = join(dataDir, "browsewright.db")
    const outsideSecret = join(base, "outside-secret.txt")

    for (const [p, content] of [
      [scratchFile, "scratch"],
      [externalFile, "hello"],
      [envFile, "SECRET=1"],
      [envExample, "SECRET=example"],
      [sshKey, "PRIVATE KEY"],
      [pemFile, "PEM"],
      [credFile, "{}"],
      [gitConfig, "[core]"],
      [dbFile, "sqlite"],
      [outsideSecret, "nope"],
    ]) {
      writeFileSync(p, content)
    }

    // 1. Scratch file always works (relative & absolute)
    const relRes = confineArguments(scratch, uploadSchema, { uid: "1", filePaths: ["local.txt"] }, undefined, "upload_file")
    assert.deepEqual(relRes.filePaths.length, 1)

    // 2. External denied when allowedReadRoots is empty
    assert.throws(
      () => confineArguments(scratch, uploadSchema, { uid: "1", filePaths: [externalFile] }, { allowedReadRoots: [] }, "upload_file"),
      /BROWSER_DENIED/,
    )

    // 3. External allowed when in allowedReadRoots; scratch still works even with dataDir excluded
    const opts = { allowedReadRoots: [external, dataDir], excludedDirs: [dataDir] }
    const okScratch = confineArguments(scratch, uploadSchema, { uid: "1", filePaths: [scratchFile] }, opts, "upload_file")
    assert.equal(okScratch.filePaths.length, 1)

    const okExternal = confineArguments(scratch, uploadSchema, { uid: "1", filePaths: [externalFile] }, opts, "upload_file")
    assert.equal(okExternal.filePaths.length, 1)

    const okEnvExample = confineArguments(scratch, uploadSchema, { uid: "1", filePaths: [envExample] }, opts, "upload_file")
    assert.equal(okEnvExample.filePaths.length, 1)

    // 4. Sensitive files and excludedDirs denied
    for (const bad of [envFile, sshKey, pemFile, credFile, gitConfig, dbFile, outsideSecret]) {
      assert.throws(
        () => confineArguments(scratch, uploadSchema, { uid: "1", filePaths: [bad] }, opts, "upload_file"),
        /BROWSER_DENIED/,
        `Expected ${bad} to be denied`,
      )
    }

    // 5. Symlink escapes & symlink to .env denied (best-effort on Windows without symlink privileges)
    try {
      const escapeLink = join(external, "link-out.txt")
      const envLink = join(external, "link-env.txt")
      symlinkSync(outsideSecret, escapeLink)
      symlinkSync(envFile, envLink)
      assert.throws(
        () => confineArguments(scratch, uploadSchema, { uid: "1", filePaths: [escapeLink] }, opts, "upload_file"),
        /BROWSER_DENIED/,
      )
      assert.throws(
        () => confineArguments(scratch, uploadSchema, { uid: "1", filePaths: [envLink] }, opts, "upload_file"),
        /BROWSER_DENIED/,
      )
    } catch (err) {
      if (err && typeof err === "object" && "code" in err && err.code === "EPERM") {
        // Windows without Developer Mode / admin cannot create file symlinks
      } else {
        throw err
      }
    }

    // 6. pathNotes reflects configured roots
    const noteEmpty = pathNotes(scratch, uploadSchema, [], "upload_file")
    assert.ok(noteEmpty.includes("stage_upload_file"))
    const noteConfigured = pathNotes(scratch, uploadSchema, [external], "upload_file")
    assert.ok(noteConfigured.includes(external))
    assert.ok(noteConfigured.includes("stage_upload_file"))
  })
})

test("sanitizeStageFileName strips traversal and infers extension", () => {
  assert.equal(sanitizeStageFileName("../../evil.txt"), "evil.txt")
  assert.equal(sanitizeStageFileName("..\\..\\win.png"), "win.png")
  assert.match(sanitizeStageFileName(undefined, "image/png"), /^upload-\d+\.png$/)
  assert.match(sanitizeStageFileName("..", undefined, "https://example.com/a/photo.webp?x=1"), /^upload-\d+\.webp$/)
})

test("isPrivateOrReservedIp and assertPublicStageUrl block loopback and private hosts", async () => {
  assert.equal(isPrivateOrReservedIp("127.0.0.1"), true)
  assert.equal(isPrivateOrReservedIp("10.0.0.5"), true)
  assert.equal(isPrivateOrReservedIp("172.16.1.1"), true)
  assert.equal(isPrivateOrReservedIp("192.168.1.10"), true)
  assert.equal(isPrivateOrReservedIp("169.254.169.254"), true)
  assert.equal(isPrivateOrReservedIp("::1"), true)
  assert.equal(isPrivateOrReservedIp("::ffff:127.0.0.1"), true)
  assert.equal(isPrivateOrReservedIp("8.8.8.8"), false)

  const prev = process.env.BROWSEWRIGHT_ALLOW_PRIVATE_STAGE_URLS
  delete process.env.BROWSEWRIGHT_ALLOW_PRIVATE_STAGE_URLS
  try {
    await assert.rejects(() => assertPublicStageUrl("http://127.0.0.1:8080/a.png"), /BROWSER_DENIED/)
    await assert.rejects(() => assertPublicStageUrl("http://localhost/a.png"), /BROWSER_DENIED/)
    await assert.rejects(() => assertPublicStageUrl("file:///etc/passwd"), /BROWSER_DENIED/)
    await assert.rejects(() => assertPublicStageUrl("https://user:pass@example.com/a.png"), /BROWSER_DENIED/)
  } finally {
    if (prev !== undefined) process.env.BROWSEWRIGHT_ALLOW_PRIVATE_STAGE_URLS = prev
  }
})

test("stageUploadFile supports base64, data URL, text, url, and enforces validation", async () => {
  const base = mkdtempSync(join(tmpdir(), "bw-stage-test-"))
  const scratch = join(base, "scratch")
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "image/png" })
    res.end(Buffer.from("png-bytes"))
  })
  await new Promise((r) => server.listen(0, "127.0.0.1", r))
  const port = server.address().port
  const prev = process.env.BROWSEWRIGHT_ALLOW_PRIVATE_STAGE_URLS

  try {
    // base64 raw
    const b64 = await stageUploadFile(scratch, {
      fileName: "../../hello.txt",
      base64: Buffer.from("hello world").toString("base64"),
    })
    assert.equal(b64.fileName, "hello.txt")
    assert.equal(b64.bytes, 11)
    assert.equal(readFileSync(b64.filePath, "utf8"), "hello world")

    // data URL
    const dataUrl = await stageUploadFile(scratch, {
      base64: `data:image/png;base64,${Buffer.from("abc").toString("base64")}`,
    })
    assert.equal(dataUrl.mimeType, "image/png")
    assert.match(dataUrl.fileName, /\.png$/)
    assert.equal(dataUrl.bytes, 3)

    // text
    const txt = await stageUploadFile(scratch, {
      fileName: "note.md",
      text: "# hi",
    })
    assert.equal(txt.fileName, "note.md")
    assert.equal(readFileSync(txt.filePath, "utf8"), "# hi")

    // url blocked by default
    delete process.env.BROWSEWRIGHT_ALLOW_PRIVATE_STAGE_URLS
    await assert.rejects(
      () => stageUploadFile(scratch, { url: `http://127.0.0.1:${port}/img.png` }),
      /BROWSER_DENIED/,
    )

    // url allowed when env override enabled
    process.env.BROWSEWRIGHT_ALLOW_PRIVATE_STAGE_URLS = "true"
    const fetched = await stageUploadFile(scratch, {
      fileName: "fetched.png",
      url: `http://127.0.0.1:${port}/img.png`,
    })
    assert.equal(fetched.fileName, "fetched.png")
    assert.equal(fetched.bytes, 9)
    assert.equal(readFileSync(fetched.filePath, "utf8"), "png-bytes")

    // multiple / missing sources rejected
    await assert.rejects(() => stageUploadFile(scratch, {}), /BAD_REQUEST/)
    await assert.rejects(
      () => stageUploadFile(scratch, { text: "a", base64: "YQ==" }),
      /BAD_REQUEST/,
    )

    // oversized text rejected
    await assert.rejects(
      () => stageUploadFile(scratch, { text: "x".repeat(MAX_STAGE_FILE_BYTES + 1) }),
      /PAYLOAD_TOO_LARGE/,
    )
  } finally {
    if (prev === undefined) delete process.env.BROWSEWRIGHT_ALLOW_PRIVATE_STAGE_URLS
    else process.env.BROWSEWRIGHT_ALLOW_PRIVATE_STAGE_URLS = prev
    server.close()
    rmSync(base, { recursive: true, force: true })
  }
})
