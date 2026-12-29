import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { isLocalDirectRequest, parseProcNetRouteGateways } from "../apps/server/dist/auth.js"

const __dirname = dirname(fileURLToPath(import.meta.url))
const rootDir = join(__dirname, "..")

// 1. Verify server.json binds published Docker port to loopback only.
const serverJson = JSON.parse(readFileSync(join(rootDir, "server.json"), "utf8"))
const ociPackage = (serverJson.packages ?? []).find((pkg) => pkg.registryType === "oci")
assert.ok(ociPackage, "server.json must contain an oci package")
const portArg = (ociPackage.runtimeArguments ?? []).find(
  (arg) => arg.type === "named" && arg.name === "-p",
)
assert.ok(portArg, "server.json oci package must define a -p runtimeArgument")
assert.equal(
  portArg.value,
  "127.0.0.1:8787:8787",
  `server.json -p must be 127.0.0.1:8787:8787, got ${portArg.value}`,
)
assert.match(portArg.value, /^127\.0\.0\.1:\d+:\d+$/)

// 2. Verify /proc/net/route default gateway parsing.
const sampleLeRoutes = [
  "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT",
  "eth0\t00000000\t010011AC\t0003\t0\t0\t0\t00000000\t0\t0\t0",
  "eth1\t00000000\t0202000A\t0003\t0\t0\t0\t00000000\t0\t0\t0",
  "eth0\t000011AC\t010011AC\t0003\t0\t0\t0\t0000FFFF\t0\t0\t0", // non-default destination
  "eth0\t00000000\t010012AC\t0001\t0\t0\t0\t00000000\t0\t0\t0", // missing RTF_GATEWAY (0x2)
  "eth0\t00000000\t00000000\t0003\t0\t0\t0\t00000000\t0\t0\t0", // zero gateway
  "eth0\t00000000\t01010101\t0003\t0\t0\t0\t00000000\t0\t0\t0", // public gateway IP
].join("\n")

assert.deepEqual(
  parseProcNetRouteGateways(sampleLeRoutes, "LE"),
  new Set(["172.17.0.1", "10.0.2.2"]),
)

const sampleBeRoutes = [
  "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT",
  "eth0\t00000000\tAC110001\t0003\t0\t0\t0\t00000000\t0\t0\t0",
].join("\n")

assert.deepEqual(parseProcNetRouteGateways(sampleBeRoutes, "BE"), new Set(["172.17.0.1"]))
assert.deepEqual(parseProcNetRouteGateways("", "LE"), new Set())

// 3. Verify isLocalDirectRequest enforcement.
const makeReq = ({ remoteAddress, host = "localhost:8787", headers = {} }) => ({
  headers: {
    ...(host !== undefined ? { host } : {}),
    ...headers,
  },
  socket: { remoteAddress },
  ip: remoteAddress,
})

const dockerOpts = { inDocker: true, dockerGateways: new Set(["172.17.0.1"]) }
const dockerEmptyOpts = { inDocker: true, dockerGateways: new Set() }
const nonDockerOpts = { inDocker: false, dockerGateways: new Set(["172.17.0.1"]) }

// Loopback peers accepted with loopback Host and no forwarding headers.
for (const addr of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
  assert.equal(isLocalDirectRequest(makeReq({ remoteAddress: addr }), dockerOpts), true)
}

// Forwarding headers always rejected for both loopback and Docker gateway peers.
const forwardingHeaders = [
  { "x-forwarded-for": "203.0.113.10" },
  { "x-forwarded-host": "example.com" },
  { "cf-connecting-ip": "203.0.113.10" },
  { forwarded: "for=203.0.113.10" },
]
for (const hdr of forwardingHeaders) {
  assert.equal(isLocalDirectRequest(makeReq({ remoteAddress: "127.0.0.1", headers: hdr }), dockerOpts), false)
  assert.equal(isLocalDirectRequest(makeReq({ remoteAddress: "172.17.0.1", headers: hdr }), dockerOpts), false)
}

// Non-loopback Host headers always rejected.
for (const host of ["192.168.1.10:8787", "example.com"]) {
  assert.equal(isLocalDirectRequest(makeReq({ remoteAddress: "127.0.0.1", host }), dockerOpts), false)
  assert.equal(isLocalDirectRequest(makeReq({ remoteAddress: "172.17.0.1", host }), dockerOpts), false)
}

// In Docker with known gateway: only gateway is accepted; LAN/private and sibling containers rejected.
assert.equal(isLocalDirectRequest(makeReq({ remoteAddress: "172.17.0.1" }), dockerOpts), true)
assert.equal(isLocalDirectRequest(makeReq({ remoteAddress: "::ffff:172.17.0.1" }), dockerOpts), true)
for (const rejectedPeer of ["192.168.1.50", "10.0.0.7", "172.17.0.3"]) {
  assert.equal(
    isLocalDirectRequest(makeReq({ remoteAddress: rejectedPeer }), dockerOpts),
    false,
    `Expected peer ${rejectedPeer} to be rejected in Docker mode`,
  )
}

// In Docker with empty gateways (fail closed): all private peers rejected, loopback still allowed.
for (const rejectedPeer of ["192.168.1.50", "10.0.0.7", "172.17.0.1"]) {
  assert.equal(isLocalDirectRequest(makeReq({ remoteAddress: rejectedPeer }), dockerEmptyOpts), false)
}
assert.equal(isLocalDirectRequest(makeReq({ remoteAddress: "127.0.0.1" }), dockerEmptyOpts), true)

// Outside Docker: Docker gateway IP is rejected even if present in options.
assert.equal(isLocalDirectRequest(makeReq({ remoteAddress: "172.17.0.1" }), nonDockerOpts), false)

console.log("PASS verify-auth-security: server.json loopback bind, /proc/net/route parsing, and isLocalDirectRequest checks passed")
