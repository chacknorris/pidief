"use client"

import { useState, type MouseEvent } from "react"
import { Check, CheckCircle2, Download, Gauge } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { saveBlobToUserDestination } from "@/lib/file-save"
import { formatPageRanges, parsePageRanges } from "@/lib/page-selection"
import { cn } from "@/lib/utils"
import {
  togglePageSelection,
  type ExportSelection,
} from "@/hooks/use-export-selection"
import type { ExportArtifact, ExportProfile, ExportRequest } from "@/types/pdf"

interface ExportDialogProps {
  selection: ExportSelection
  pageOrder: string[]
  buildExportPDF: (request: ExportRequest) => Promise<ExportArtifact | null>
  copy: {
    title: string
    description: string
    profile: string
    standard: string
    standardDescription: string
    email: string
    emailDescription: string
    targetSize: string
    targetHint: string
    dpi: string
    quality: string
    measure: string
    measuring: string
    download: string
    cancel: string
    measured: (size: string) => string
    withinTarget: (target: string) => string
    overTarget: (target: string) => string
    warning: string
    pages: string
    allPages: (count: number) => string
    selectedPages: string
    range: string
    rangePlaceholder: string
    rangeInvalid: (token: string) => string
    selectAll: string
    selectNone: string
    selectedCount: (count: number, total: number) => string
    selectionHint: string
    noSelection: string
    saved: (fileName: string) => string
    close: string
  }
}

const DEFAULT_DPI = 120
const DEFAULT_QUALITY = 0.72
const DEFAULT_TARGET_SIZE_MB = 10

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function ExportDialog({
  selection,
  pageOrder,
  buildExportPDF,
  copy,
}: ExportDialogProps) {
  const {
    dialogOpen: open,
    dialogProfile: initialProfile,
    dialogScope: initialScope,
    setDialogOpen: onOpenChange,
    selectedIds,
    setSelectedIds,
    exportedIds,
    markExported,
  } = selection
  const [profile, setProfile] = useState<ExportProfile>(initialProfile)
  const [dpi, setDpi] = useState(DEFAULT_DPI)
  const [quality, setQuality] = useState(DEFAULT_QUALITY)
  const [targetSizeMb, setTargetSizeMb] = useState(DEFAULT_TARGET_SIZE_MB)
  const [artifact, setArtifact] = useState<ExportArtifact | null>(null)
  const [isMeasuring, setIsMeasuring] = useState(false)
  // Page selection and "already exported" marks live in the shared selection
  // state, so they are also shown (and editable) in the pages panel.
  const [scope, setScope] = useState(initialScope)
  const [anchorId, setAnchorId] = useState<string | null>(null)
  const [rangeText, setRangeText] = useState("")
  const [rangeError, setRangeError] = useState<string | null>(null)
  const [savedFileName, setSavedFileName] = useState<string | null>(null)

  const totalPages = pageOrder.length
  const selectedSet = new Set(selectedIds)
  const exportedSet = new Set(exportedIds)
  const orderedSelection = pageOrder.filter((id) => selectedSet.has(id))
  const selectedNumbers = pageOrder.flatMap((id, index) =>
    selectedSet.has(id) ? [index + 1] : [],
  )
  const selectionEmpty = scope === "selection" && !orderedSelection.length

  const applySelection = (ids: string[]) => {
    const next = new Set(ids)
    setSelectedIds(pageOrder.filter((id) => next.has(id)))
    setRangeText(
      formatPageRanges(
        pageOrder.flatMap((id, index) => (next.has(id) ? [index + 1] : [])),
      ),
    )
    setRangeError(null)
    setArtifact(null)
    setSavedFileName(null)
  }

  const handlePageClick = (pageId: string, event: MouseEvent) => {
    applySelection(
      togglePageSelection(pageOrder, selectedIds, pageId, {
        range: event.shiftKey,
        anchorId,
      }),
    )
    setAnchorId(pageId)
  }

  const commitRangeText = () => {
    const result = parsePageRanges(rangeText, totalPages)
    if (!result.ok) {
      setRangeError(copy.rangeInvalid(result.invalidToken))
      return
    }
    applySelection(result.pages.map((page) => pageOrder[page - 1]))
  }

  // The parent opens the dialog by flipping `open`, so reset the per-export
  // settings on that transition (selection and exported marks are kept).
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setScope(initialScope)
      setSavedFileName(null)
      setProfile(initialProfile)
      setDpi(DEFAULT_DPI)
      setQuality(DEFAULT_QUALITY)
      setTargetSizeMb(DEFAULT_TARGET_SIZE_MB)
      setArtifact(null)
      setRangeError(null)
      // Page numbers may have shifted if pages were moved since last time.
      setRangeText(formatPageRanges(selectedNumbers))
    }
  }

  const request: ExportRequest = {
    profile,
    emailDpi: dpi,
    emailQuality: quality,
    ...(scope === "selection" ? { pageIds: orderedSelection } : {}),
  }

  const handleMeasure = async () => {
    if (selectionEmpty) return
    setIsMeasuring(true)
    setSavedFileName(null)
    setArtifact(null)
    try {
      setArtifact(await buildExportPDF(request))
    } finally {
      setIsMeasuring(false)
    }
  }

  const handleDownload = async () => {
    if (!artifact) return
    const saved = await saveBlobToUserDestination(artifact.blob, {
      suggestedName: artifact.fileName,
      types: [
        {
          description: "PDF",
          accept: { "application/pdf": [".pdf"] },
        },
      ],
    })
    if (!saved) return
    if (scope === "all") {
      onOpenChange(false)
      return
    }
    // Stay open so the next batch of pages can be picked and exported.
    markExported(artifact.request.pageIds ?? [])
    setSavedFileName(artifact.fileName)
    setSelectedIds([])
    setRangeText("")
    setAnchorId(null)
    setArtifact(null)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Gauge className="h-5 w-5 text-primary" />
            {copy.title}
          </DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <div className="space-y-2">
            <Label>{copy.pages}</Label>
            <div
              role="radiogroup"
              aria-label={copy.pages}
              className="grid grid-cols-2 gap-1 rounded-md bg-muted p-1"
            >
              {(["all", "selection"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={scope === value}
                  onClick={() => {
                    setScope(value)
                    setArtifact(null)
                    setSavedFileName(null)
                  }}
                  className={cn(
                    "rounded px-3 py-1.5 text-sm font-medium transition-colors",
                    scope === value
                      ? "bg-background text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {value === "all"
                    ? copy.allPages(totalPages)
                    : copy.selectedPages}
                </button>
              ))}
            </div>

            {scope === "selection" && (
              <div className="space-y-3 rounded-md border border-border bg-muted/30 p-3">
                <div className="flex items-center gap-2">
                  <Label htmlFor="exportPageRange" className="shrink-0">
                    {copy.range}
                  </Label>
                  <Input
                    id="exportPageRange"
                    value={rangeText}
                    placeholder={copy.rangePlaceholder}
                    onChange={(event) => {
                      setRangeText(event.target.value)
                      setRangeError(null)
                    }}
                    onBlur={commitRangeText}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault()
                        commitRangeText()
                      }
                    }}
                    aria-invalid={rangeError ? true : undefined}
                    className="h-8"
                  />
                </div>
                {rangeError && (
                  <p className="text-xs font-medium text-destructive">
                    {rangeError}
                  </p>
                )}

                <div className="grid max-h-44 grid-cols-8 gap-1.5 overflow-y-auto pr-1">
                  {pageOrder.map((pageId, index) => {
                    const isSelected = selectedSet.has(pageId)
                    const wasExported = exportedSet.has(pageId)
                    return (
                      <button
                        key={pageId}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={(event) => handlePageClick(pageId, event)}
                        className={cn(
                          "relative h-9 rounded-md border text-sm font-medium tabular-nums transition-colors",
                          isSelected
                            ? "border-primary bg-primary text-primary-foreground"
                            : wasExported
                              ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-800 hover:border-primary dark:text-emerald-300"
                              : "border-border bg-background hover:border-primary",
                        )}
                      >
                        {index + 1}
                        {wasExported && (
                          <Check
                            aria-hidden="true"
                            className={cn(
                              "absolute right-0.5 top-0.5 h-3 w-3",
                              isSelected
                                ? "text-primary-foreground"
                                : "text-emerald-600",
                            )}
                          />
                        )}
                      </button>
                    )
                  })}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-muted-foreground">
                    {copy.selectedCount(selectedNumbers.length, totalPages)}
                  </span>
                  <div className="flex gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => applySelection(pageOrder)}
                    >
                      {copy.selectAll}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => applySelection([])}
                    >
                      {copy.selectNone}
                    </Button>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  {copy.selectionHint}
                </p>
              </div>
            )}
          </div>

          {savedFileName && (
            <div className="flex items-start gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/5 p-3 text-sm">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>{copy.saved(savedFileName)}</span>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="exportProfile">{copy.profile}</Label>
            <Select
              value={profile}
              onValueChange={(value) => {
                setProfile(value as ExportProfile)
                setArtifact(null)
              }}
            >
              <SelectTrigger id="exportProfile">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="standard">
                  <div>
                    <div>{copy.standard}</div>
                    <div className="text-xs text-muted-foreground">
                      {copy.standardDescription}
                    </div>
                  </div>
                </SelectItem>
                <SelectItem value="email">
                  <div>
                    <div>{copy.email}</div>
                    <div className="text-xs text-muted-foreground">
                      {copy.emailDescription}
                    </div>
                  </div>
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="targetSizeMb">{copy.targetSize}</Label>
              <Input
                id="targetSizeMb"
                type="number"
                min={0.1}
                max={1000}
                step={0.5}
                value={targetSizeMb}
                onChange={(event) => {
                  setTargetSizeMb(
                    Math.max(
                      0.1,
                      Math.min(1000, Number(event.target.value) || 0.1),
                    ),
                  )
                }}
                className="h-8 w-24"
              />
            </div>
            <p className="text-xs text-muted-foreground">{copy.targetHint}</p>
          </div>

          {profile === "email" && (
            <div className="space-y-4 rounded-md border border-border bg-muted/30 p-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="emailDpi">{copy.dpi}</Label>
                  <Input
                    id="emailDpi"
                    type="number"
                    min={72}
                    max={180}
                    step={12}
                    value={dpi}
                    onChange={(event) => {
                      setDpi(
                        Math.max(
                          72,
                          Math.min(180, Number(event.target.value) || 72),
                        ),
                      )
                      setArtifact(null)
                    }}
                    className="h-8 w-24"
                  />
                </div>
                <Slider
                  min={72}
                  max={180}
                  step={12}
                  value={[dpi]}
                  onValueChange={([value]) => {
                    setDpi(value)
                    setArtifact(null)
                  }}
                />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="emailQuality">{copy.quality}</Label>
                  <span className="text-xs text-muted-foreground">
                    {Math.round(quality * 100)}%
                  </span>
                </div>
                <Slider
                  id="emailQuality"
                  min={0.4}
                  max={0.9}
                  step={0.04}
                  value={[quality]}
                  onValueChange={([value]) => {
                    setQuality(value)
                    setArtifact(null)
                  }}
                />
              </div>
              <p className="text-xs text-muted-foreground">{copy.warning}</p>
            </div>
          )}

          {artifact && (
            <div
              className={`rounded-md border p-4 ${
                artifact.sizeBytes <= targetSizeMb * 1024 * 1024
                  ? "border-emerald-500/40 bg-emerald-500/5"
                  : "border-amber-500/40 bg-amber-500/5"
              }`}
            >
              <p className="text-sm font-semibold">
                {copy.measured(formatBytes(artifact.sizeBytes))}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {artifact.fileName}
              </p>
              <p
                className={`mt-2 text-xs font-medium ${
                  artifact.sizeBytes <= targetSizeMb * 1024 * 1024
                    ? "text-emerald-700"
                    : "text-amber-700"
                }`}
              >
                {artifact.sizeBytes <= targetSizeMb * 1024 * 1024
                  ? copy.withinTarget(String(targetSizeMb))
                  : copy.overTarget(String(targetSizeMb))}
              </p>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            {savedFileName ? copy.close : copy.cancel}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => void handleMeasure()}
            disabled={isMeasuring || selectionEmpty}
            title={selectionEmpty ? copy.noSelection : undefined}
          >
            <Gauge className="h-4 w-4" />
            {isMeasuring ? copy.measuring : copy.measure}
          </Button>
          <Button
            type="button"
            onClick={() => void handleDownload()}
            disabled={!artifact || isMeasuring}
          >
            <Download className="h-4 w-4" />
            {copy.download}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
