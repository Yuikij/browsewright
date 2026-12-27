import { join } from "node:path"
import type { ExecutionRun, ExecutionStep, ExecutionStepKind, RuntimeOutput } from "@browsewright/shared"

export const now = () => new Date().toISOString()

export const createStepId = (prefix: string, index: number) => `${prefix}_${index}_${Math.random().toString(36).slice(2, 8)}`

export const createRuntimeOutputId = (runId: string) => `${runId}_output_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`

export const normalizeRuntimeMatch = (value?: string) => value?.trim() ?? ""

export const matchesProducer = (output: RuntimeOutput, from: string) => {
  const target = normalizeRuntimeMatch(from)
  return [output.testCaseId, output.caseCode, output.caseName]
    .map((item) => normalizeRuntimeMatch(item))
    .some((item) => item === target)
}

export const formatRuntimeValue = (value: unknown) => {
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

const containsStructuralValue = (haystack: unknown, needle: unknown): boolean => {
  if (Object.is(haystack, needle)) return true
  if (haystack === null || typeof haystack !== "object") return false
  if (needle !== null && typeof needle === "object") {
    if (formatRuntimeValue(haystack) === formatRuntimeValue(needle)) return true
  }
  if (Array.isArray(haystack)) {
    return haystack.some((item) => containsStructuralValue(item, needle))
  }
  return Object.values(haystack as Record<string, unknown>).some((value) => containsStructuralValue(value, needle))
}

export const isRuntimeOwnedData = (record: unknown, outputs: RuntimeOutput[], tempValues: Map<string, unknown>) => {
  const haystacks = [
    ...outputs.map((item) => item.value),
    ...tempValues.values(),
  ]
  return haystacks.some((item) => containsStructuralValue(item, record))
}

export const toPublicArtifactUrl = (runId: string, fileName: string) => `/artifacts/${runId}/${fileName}`

export const artifactUrlToFilePath = (runDir: string, artifactUrl: string) => join(runDir, artifactUrl.split("/").at(-1) ?? "")

export const inferMimeTypeFromPath = (filePath: string) => {
  const lower = filePath.toLowerCase()
  if (lower.endsWith(".png")) return "image/png"
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg"
  if (lower.endsWith(".webp")) return "image/webp"
  return "application/octet-stream"
}

export const createExecutionStep = (runId: string, index: number, title: string, log: string, kind?: ExecutionStepKind): ExecutionStep => ({
  id: createStepId(runId, index),
  title,
  kind,
  status: "queued",
  startedAt: now(),
  log,
})

export const markRunStep = async (
  run: ExecutionRun,
  stepIndex: number,
  status: "running" | "passed" | "failed",
  onUpdate: () => Promise<void> | void,
  log?: string,
  screenshotUrl?: string,
) => {
  const step = run.steps[stepIndex]
  if (!step) {
    return
  }
  step.status = status
  if (log) {
    step.log = log
    run.logs.push(`[${new Date().toLocaleTimeString()}] ${log}`)
  }
  if (screenshotUrl) {
    step.screenshotUrl = screenshotUrl
    run.currentViewport = screenshotUrl
  }
  if (status !== "running") {
    step.finishedAt = now()
  }
  await onUpdate()
}
