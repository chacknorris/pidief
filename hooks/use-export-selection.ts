"use client"

import { useCallback, useState } from "react"
import type { ExportProfile } from "@/types/pdf"

export type ExportPageScope = "all" | "selection"

/**
 * UI state shared by the page panel and the export dialog: which pages are
 * picked for a partial export, which were already exported this session, and
 * how the export dialog should open.
 */
export interface ExportSelection {
  selectedIds: string[]
  setSelectedIds: (ids: string[]) => void
  exportedIds: string[]
  markExported: (ids: string[]) => void
  dialogOpen: boolean
  dialogProfile: ExportProfile
  dialogScope: ExportPageScope
  openDialog: (profile?: ExportProfile, scope?: ExportPageScope) => void
  setDialogOpen: (open: boolean) => void
}

export function useExportSelection(): ExportSelection {
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [exportedIds, setExportedIds] = useState<string[]>([])
  const [dialogOpen, setDialogOpen] = useState(false)
  const [dialogProfile, setDialogProfile] = useState<ExportProfile>("standard")
  const [dialogScope, setDialogScope] = useState<ExportPageScope>("all")

  const markExported = useCallback((ids: string[]) => {
    setExportedIds((current) => [...new Set([...current, ...ids])])
  }, [])

  const openDialog = useCallback(
    (profile: ExportProfile = "standard", scope: ExportPageScope = "all") => {
      setDialogProfile(profile)
      setDialogScope(scope)
      setDialogOpen(true)
    },
    [],
  )

  return {
    selectedIds,
    setSelectedIds,
    exportedIds,
    markExported,
    dialogOpen,
    dialogProfile,
    dialogScope,
    openDialog,
    setDialogOpen,
  }
}

/** Adds or removes a page; with `range`, selects everything from `anchorId`. */
export function togglePageSelection(
  pageOrder: string[],
  selectedIds: string[],
  pageId: string,
  options: { range?: boolean; anchorId?: string | null } = {},
): string[] {
  const selected = new Set(selectedIds)
  const { range, anchorId } = options

  if (range && anchorId && pageOrder.includes(anchorId)) {
    const from = pageOrder.indexOf(anchorId)
    const to = pageOrder.indexOf(pageId)
    pageOrder
      .slice(Math.min(from, to), Math.max(from, to) + 1)
      .forEach((id) => selected.add(id))
  } else if (selected.has(pageId)) {
    selected.delete(pageId)
  } else {
    selected.add(pageId)
  }

  return pageOrder.filter((id) => selected.has(id))
}
