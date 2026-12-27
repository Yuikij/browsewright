import { useEffect, useState } from "react"
import { Send } from "lucide-react"
import { EmptyState } from "../components/empty-state"
import { Button } from "../components/ui/button"
import { copyTextToClipboard, resolveUrl } from "../utils"
import { lang, t } from "../../i18n/index.js"
import type { ReadyWorkspaceController } from "../useWorkspaceController"
import { WorkbenchSidebar } from "./workbench/WorkbenchSidebar"
import { WorkbenchCodeView } from "./workbench/WorkbenchCodeView"

type WorkbenchSectionProps = {
  controller: ReadyWorkspaceController
}

export function WorkbenchSection({ controller }: WorkbenchSectionProps) {
  const {
    selectedCase,
    latestScript,
    selectedScript,
    startVerification,
    busy,
    activeRecorderSession,
    startRecorder,
    stopRecorder,
    sendRecorderInteraction,
  } = controller

  const [overrideUrl, setOverrideUrl] = useState<string>(() => selectedCase?.url ?? "")
  const [recorderText, setRecorderText] = useState("")
  const [copied, setCopied] = useState(false)
  const [isDirty, setIsDirty] = useState(false)

  useEffect(() => {
    setOverrideUrl(selectedCase?.url ?? "")
  }, [selectedCase?.id, selectedCase?.url])

  const handleCopy = async () => {
    const code = selectedScript?.code ?? latestScript?.code
    if (code && (await copyTextToClipboard(code))) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  const recorderRunning = activeRecorderSession?.status === "running" || activeRecorderSession?.status === "starting"
  const verificationScriptId = selectedScript?.id ?? selectedCase?.latestScriptId ?? latestScript?.id

  if (!selectedCase) {
    return (
      <EmptyState
        actionLabel={t("wb.goToCases")}
        description={t("wb.workbenchEmptyDescription")}
        onAction={() => controller.setActiveSection("cases")}
        title={t("wb.workbenchTitle")}
      />
    )
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex items-center gap-2 text-xs text-muted-foreground select-none pb-2 border-b border-border/30">
        <span className="hover:text-foreground cursor-pointer transition-colors" onClick={() => controller.setActiveSection("cases")}>
          {t("wb.breadcrumbCases")}
        </span>
        <span className="material-symbols-outlined text-[10px] text-muted-foreground/60">chevron_right</span>
        <span className="font-mono bg-secondary/80 text-secondary-foreground px-2 py-0.5 rounded border border-border/40 font-semibold text-[10px]">
          {selectedCase.caseCode}
        </span>
        <span className="material-symbols-outlined text-[10px] text-muted-foreground/60">chevron_right</span>
        <span className="truncate text-foreground font-medium max-w-[300px] sm:max-w-[500px]" title={selectedCase.purpose}>
          {selectedCase.purpose}
        </span>
      </div>

      <div className="grid gap-6 lg:grid-cols-[300px_1fr] items-start">
        <WorkbenchSidebar
          controller={controller}
          url={overrideUrl}
          setUrl={setOverrideUrl}
        />

        <main className="flex flex-col border border-border/80 bg-card/20 backdrop-blur-md rounded-2xl overflow-hidden shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-secondary/10 px-4 py-2.5">
            <span className="text-xs font-semibold text-foreground">{t("wb.tabCodeView")}</span>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="ghost" onClick={() => void handleCopy()} disabled={!(selectedScript?.code ?? latestScript?.code)}>
                {copied ? t("wb.copied") : t("wb.copyCode")}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || !verificationScriptId || isDirty}
                onClick={() => verificationScriptId && startVerification(verificationScriptId, overrideUrl || undefined)}
              >
                {t("wb.startVerification")}
              </Button>
              {recorderRunning && activeRecorderSession ? (
                <>
                  <Button size="sm" disabled={busy} onClick={() => stopRecorder(activeRecorderSession.id, false)}>
                    {t("wb.stopAndSave")}
                  </Button>
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => stopRecorder(activeRecorderSession.id, true)}>
                    {t("wb.saveAndVerify")}
                  </Button>
                </>
              ) : (
                <Button size="sm" disabled={busy} onClick={() => startRecorder(overrideUrl || undefined)}>
                  {t("wb.startRemoteRecording")}
                </Button>
              )}
            </div>
          </div>

          {recorderRunning && activeRecorderSession ? (
            <div className="border-b border-border bg-zinc-950/90 p-4 space-y-3 text-zinc-100">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="inline-block size-2 rounded-full bg-rose-500 animate-pulse" />
                  <span className="font-semibold">{t("wb.recording")}</span>
                  <span className="text-zinc-400">
                    {lang === "zh"
                      ? `已记录 ${activeRecorderSession.actions.length} 步`
                      : `${activeRecorderSession.actions.length} actions recorded`}
                  </span>
                </div>
                <form
                  className="flex min-w-[220px] flex-1 max-w-md items-center gap-1.5"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (!overrideUrl.trim()) return
                    const raw = overrideUrl.trim()
                    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`
                    void sendRecorderInteraction(activeRecorderSession.id, { type: "navigate", url })
                  }}
                >
                  <input
                    className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 font-mono text-xs text-zinc-100 outline-none focus:border-primary"
                    value={overrideUrl}
                    onChange={(e) => setOverrideUrl(e.target.value)}
                    placeholder="https://example.com"
                  />
                  <Button size="sm" type="submit" variant="secondary" className="h-7 text-xs">
                    {t("wb.goTo")}
                  </Button>
                </form>
              </div>
              {activeRecorderSession.currentViewport ? (
                <div className="overflow-hidden rounded-xl border border-zinc-800 bg-black">
                  <img
                    src={resolveUrl(activeRecorderSession.currentViewport)}
                    alt={t("wb.recordBrowserTitle")}
                    className="block max-h-[420px] w-full cursor-crosshair object-contain"
                    onClick={(e) => {
                      const img = e.currentTarget
                      const rect = img.getBoundingClientRect()
                      if (!rect.width || !rect.height || !img.naturalWidth || !img.naturalHeight) return
                      const x = Math.round(((e.clientX - rect.left) / rect.width) * img.naturalWidth)
                      const y = Math.round(((e.clientY - rect.top) / rect.height) * img.naturalHeight)
                      void sendRecorderInteraction(activeRecorderSession.id, { type: "click", x, y })
                    }}
                  />
                </div>
              ) : (
                <div className="flex h-48 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900/60 text-xs text-zinc-400">
                  {t("wb.recordEmptyText")}
                </div>
              )}
              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!recorderText) return
                  void sendRecorderInteraction(activeRecorderSession.id, { type: "input", value: recorderText })
                  setRecorderText("")
                }}
              >
                <input
                  className="flex-1 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-primary"
                  value={recorderText}
                  onChange={(e) => setRecorderText(e.target.value)}
                  placeholder={t("wb.inputTextPlaceholder")}
                />
                <Button size="sm" type="submit" disabled={!recorderText} className="h-8 text-xs">
                  <Send size={12} />
                  {t("wb.sendInput")}
                </Button>
              </form>
            </div>
          ) : null}

          <WorkbenchCodeView controller={controller} isDirty={isDirty} setIsDirty={setIsDirty} />
        </main>
      </div>
    </div>
  )
}
