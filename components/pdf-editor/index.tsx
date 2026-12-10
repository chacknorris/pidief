"use client"
import { TopBar } from "./top-bar"
import { LeftPanel } from "./left-panel"
import { CenterCanvas } from "./center-canvas"
import { RightPanel } from "./right-panel"
import { usePDFState } from "@/hooks/use-pdf-state"
import { useExportSelection } from "@/hooks/use-export-selection"

export function PDFEditor() {
  const pdfState = usePDFState()
  const exportSelection = useExportSelection()

  return (
    <div className="flex h-screen flex-col bg-background">
      <TopBar pdfState={pdfState} exportSelection={exportSelection} />
      <div className="flex flex-1 overflow-hidden">
        <LeftPanel pdfState={pdfState} exportSelection={exportSelection} />
        <CenterCanvas pdfState={pdfState} />
        <RightPanel pdfState={pdfState} />
      </div>
    </div>
  )
}
