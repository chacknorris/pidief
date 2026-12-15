import { PDFDocument, rgb, StandardFonts } from "pdf-lib"
import type { DocumentState, ExportProfile } from "@/types/pdf"
import {
  encodeStringAsUtf8,
  PIDIEF_STATE_ATTACHMENT_NAME,
} from "./editable-pdf"
import { getPdfStandardFont } from "./text-fonts"
import { getDocumentOptions, getPdfJs } from "./pdfjs"

const EDITOR_TEXT_BORDER_WIDTH = 2

export interface PDFExportOptions {
  profile?: ExportProfile
  emailDpi?: number
  emailQuality?: number
  /**
   * Export only these pages (in document order). Automatic page numbers keep
   * each page's position in the full document, so page 7 still reads "7".
   */
  pageIds?: string[]
}

/**
 * Builds an SVG path from points given in PDF user space (y grows upwards).
 * pdf-lib's drawSvgPath mirrors the y axis because SVG's y grows downwards,
 * so y is negated here to make the path land where the points say.
 */
function formatSvgPath(
  points: Array<{ x: number; y: number }>,
  closed = false,
): string {
  if (!points.length) return ""
  const path = points
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${-point.y}`)
    .join(" ")
  return closed ? `${path} Z` : path
}

function canvasToJpeg(
  canvas: HTMLCanvasElement,
  quality: number,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error("Failed to encode compact PDF page"))
          return
        }
        resolve(new Uint8Array(await blob.arrayBuffer()))
      },
      "image/jpeg",
      quality,
    )
  })
}

async function rasterizeForEmail(
  pdfBytes: Uint8Array,
  dpi = 120,
  quality = 0.72,
): Promise<Uint8Array> {
  if (typeof document === "undefined") {
    throw new Error("Compact PDF export requires a browser")
  }

  const pdfjsLib = await getPdfJs()
  const source = await pdfjsLib.getDocument({
    ...getDocumentOptions(),
    data: pdfBytes.slice(),
  }).promise
  const compactPdf = await PDFDocument.create()
  const scale = Math.max(72, dpi) / 72

  try {
    for (let index = 1; index <= source.numPages; index += 1) {
      const sourcePage = await source.getPage(index)
      const viewport = sourcePage.getViewport({ scale })
      const pageSize = sourcePage.getViewport({ scale: 1 })
      const canvas = document.createElement("canvas")
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      const context = canvas.getContext("2d")
      if (!context) throw new Error("Failed to prepare compact PDF page")

      context.fillStyle = "#ffffff"
      context.fillRect(0, 0, canvas.width, canvas.height)
      await sourcePage.render({
        canvas,
        canvasContext: context,
        viewport,
      }).promise
      const jpegBytes = await canvasToJpeg(canvas, quality)
      const image = await compactPdf.embedJpg(jpegBytes)
      const page = compactPdf.addPage([pageSize.width, pageSize.height])
      page.drawImage(image, {
        x: 0,
        y: 0,
        width: pageSize.width,
        height: pageSize.height,
      })
      canvas.width = 1
      canvas.height = 1
    }
  } finally {
    await source.destroy()
  }

  return compactPdf.save()
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const [, base64 = ""] = dataUrl.split(",", 2)

  if (typeof Buffer !== "undefined") {
    return Uint8Array.from(Buffer.from(base64, "base64"))
  }

  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

/**
 * Exports a PDF with overlays applied according to the document state.
 * This function treats the original PDF as immutable and applies all edits as overlays.
 *
 * @param originalPdfSources - Array of original PDFs as ArrayBuffers
 * @param documentState - The complete document state with all overlays
 * @returns A Uint8Array containing the final PDF
 */
export async function exportFinalPDF(
  originalPdfSources: ArrayBuffer[],
  documentState: DocumentState,
  options: PDFExportOptions = {},
): Promise<Uint8Array> {
  try {
    const { document: doc, pagination, pageMetrics } = documentState

    if (!doc) {
      throw new Error("No document in state")
    }

    if (!originalPdfSources.length) {
      throw new Error("No PDF sources available")
    }

    // Load all source PDFs (each import is a source)
    const sourcePdfs = await Promise.all(
      originalPdfSources.map((bytes) => PDFDocument.load(bytes)),
    )

    // Build a new PDF so we can respect the current page order
    const pdfDoc = await PDFDocument.create()

    const selectedPageIds = options.pageIds ? new Set(options.pageIds) : null
    const pageEntries = doc.pageOrder
      .map((pageId, index) => ({
        pageId,
        documentIndex: index,
        metrics: pageMetrics[pageId],
        sourceIndex: pageMetrics[pageId]?.sourceIndex ?? 0,
        sourcePageIndex: pageMetrics[pageId]?.pageIndex ?? index,
      }))
      .filter((entry) => !selectedPageIds || selectedPageIds.has(entry.pageId))

    if (!pageEntries.length) {
      throw new Error("No pages selected for export")
    }

    const signatureAssets = new Map(
      (documentState.signatureAssets || []).map((asset) => [asset.id, asset]),
    )

    for (let i = 0; i < pageEntries.length; i++) {
      const { pageId, documentIndex, metrics, sourceIndex, sourcePageIndex } =
        pageEntries[i]
      const pageData = documentState.pages[pageId]

      const sourcePdf = sourcePdfs[sourceIndex] ?? sourcePdfs[0]
      const [page] = sourcePdf
        ? await pdfDoc.copyPages(sourcePdf, [sourcePageIndex])
        : [undefined]

      if (!page || !pageData) continue

      pdfDoc.addPage(page)

      const { width: pageWidth, height: pageHeight } = page.getSize()
      const canvasSize = getCanvasSize(
        metrics,
        { width: pageWidth, height: pageHeight },
        documentState.coordinateSpace === "legacy-612",
      )
      const canvasWidth = canvasSize.width
      const canvasHeight = canvasSize.height
      const useTransform =
        documentState.coordinateSpace !== "legacy-612" &&
        Array.isArray(metrics?.transform) &&
        metrics?.transform?.length === 6

      // ===== PAGE NUMBERS =====
      const manualPaginationText = pagination.enabled
        ? ""
        : [pageData.footer?.number, pageData.footer?.detail]
            .filter((value) => value?.trim())
            .join(" - ")

      if (pagination.enabled || manualPaginationText) {
        const pageNumber = documentIndex + pagination.startAt
        const font = await pdfDoc.embedFont(StandardFonts.Helvetica)
        const fontSize = 12
        const text = pagination.enabled
          ? String(pageNumber)
          : manualPaginationText
        const textWidth = font.widthOfTextAtSize(text, fontSize)

        let x = 0
        let y = 0

        switch (pagination.position) {
          case "bottom-center":
            x = (pageWidth - textWidth) / 2
            y = 20
            break
          case "bottom-right":
            x = pageWidth - textWidth - 20
            y = 20
            break
          case "top-right":
            x = pageWidth - textWidth - 20
            y = pageHeight - 20 - fontSize
            break
        }

        if (pagination.backgroundBox) {
          const padding = 5
          const boxWidth = textWidth + padding * 2
          const boxHeight = fontSize + padding * 2
          const boxX = x - padding
          const boxY = y - padding

          page.drawRectangle({
            x: boxX,
            y: boxY,
            width: boxWidth,
            height: boxHeight,
            color: rgb(1, 1, 1),
          })
        }

        page.drawText(text, {
          x,
          y,
          size: fontSize,
          font,
          color: rgb(0, 0, 0),
        })
      }

      // ===== HIGHLIGHTS =====
      if (pageData.highlights && pageData.highlights.length > 0) {
        for (const highlight of pageData.highlights) {
          const mapped = mapElementRect(
            highlight,
            { width: canvasWidth, height: canvasHeight },
            { width: pageWidth, height: pageHeight },
            useTransform ? metrics?.transform : undefined,
          )
          const showFill = highlight.style !== "border"
          const showBorder = highlight.style !== "fill"
          const fillColor = hexToRgb(highlight.fillColor ?? highlight.color)
          const borderColor = hexToRgb(highlight.borderColor ?? highlight.color)
          const fillOpacity = highlight.fillOpacity ?? highlight.opacity
          const borderOpacity = highlight.borderOpacity ?? highlight.opacity
          const borderWidth = showBorder
            ? Math.max(1, (highlight.borderWidth ?? 2) * mapped.scale)
            : 0

          page.drawRectangle({
            x: mapped.x,
            y: mapped.y,
            width: mapped.width,
            height: mapped.height,
            color: showFill
              ? rgb(fillColor.r, fillColor.g, fillColor.b)
              : undefined,
            opacity: showFill ? fillOpacity : undefined,
            borderColor: showBorder
              ? rgb(borderColor.r, borderColor.g, borderColor.b)
              : undefined,
            borderWidth: showBorder ? borderWidth : undefined,
            borderOpacity: showBorder ? borderOpacity : undefined,
          })
        }
      }

      // ===== ARROWS =====
      if (pageData.arrows && pageData.arrows.length > 0) {
        for (const arrow of pageData.arrows) {
          const mapped = mapElementRect(
            arrow,
            { width: canvasWidth, height: canvasHeight },
            { width: pageWidth, height: pageHeight },
            useTransform ? metrics?.transform : undefined,
          )
          const color = hexToRgb(arrow.color)

          const stroke = Math.max(1, arrow.thickness * mapped.scale)
          const headSize = Math.min(
            mapped.width / 2,
            Math.max(stroke * 3, mapped.height * 0.35),
          )
          const mid = mapped.height / 2
          const shaftEnd = Math.max(headSize, mapped.width - headSize)

          const points = [
            { x: 0, y: mid },
            { x: shaftEnd, y: mid },
            { x: shaftEnd, y: mid }, // duplicate for polyline start
            { x: mapped.width - headSize, y: mid + headSize },
            { x: mapped.width, y: mid },
            { x: mapped.width - headSize, y: mid - headSize },
          ]

          // The editor rotates clockwise (CSS); PDF user space has y pointing
          // up, where the same visual rotation is a negative angle.
          const angleRad = (-(arrow.angle ?? 0) * Math.PI) / 180
          const sin = Math.sin(angleRad)
          const cos = Math.cos(angleRad)

          const rotate = (px: number, py: number) => {
            const dx = px
            const dy = py - mid
            const rx = dx * cos - dy * sin
            const ry = dx * sin + dy * cos
            return { x: rx + mapped.x, y: ry + (mapped.y + mid) }
          }

          const [p0, p1, , p2, p3, p4] = points.map((p) => rotate(p.x, p.y))

          const linePath = formatSvgPath([p0, p1])
          const headPath = formatSvgPath([p1, p2, p3, p4], true)

          page.drawSvgPath(linePath, {
            x: 0,
            y: 0,
            borderColor: rgb(color.r, color.g, color.b),
            borderWidth: stroke,
          })

          page.drawSvgPath(headPath, {
            x: 0,
            y: 0,
            color: rgb(color.r, color.g, color.b),
          })
        }
      }

      // ===== TEXT =====
      if (pageData.images && pageData.images.length > 0) {
        for (const imageElement of pageData.images) {
          const mapped = mapElementRect(
            imageElement,
            { width: canvasWidth, height: canvasHeight },
            { width: pageWidth, height: pageHeight },
            useTransform ? metrics?.transform : undefined,
          )
          const imageBytes = dataUrlToUint8Array(imageElement.src)
          const embeddedImage =
            imageElement.mimeType === "image/png"
              ? await pdfDoc.embedPng(imageBytes)
              : await pdfDoc.embedJpg(imageBytes)

          page.drawImage(embeddedImage, {
            x: mapped.x,
            y: mapped.y,
            width: mapped.width,
            height: mapped.height,
          })
        }
      }

      // ===== SIGNATURES =====
      if (pageData.signatures && pageData.signatures.length > 0) {
        for (const signatureElement of pageData.signatures) {
          const asset = signatureAssets.get(signatureElement.assetId)
          if (!asset) continue
          const mapped = mapElementRect(
            signatureElement,
            { width: canvasWidth, height: canvasHeight },
            { width: pageWidth, height: pageHeight },
            useTransform ? metrics?.transform : undefined,
          )

          if (asset.source === "image" && asset.src && asset.mimeType) {
            const imageBytes = dataUrlToUint8Array(asset.src)
            const embeddedImage =
              asset.mimeType === "image/png"
                ? await pdfDoc.embedPng(imageBytes)
                : await pdfDoc.embedJpg(imageBytes)
            page.drawImage(embeddedImage, {
              x: mapped.x,
              y: mapped.y,
              width: mapped.width,
              height: mapped.height,
            })
          }

          if (asset.source === "draw" && asset.strokes) {
            for (const stroke of asset.strokes) {
              const points = stroke.points.map((point) => ({
                x: mapped.x + (point.x / asset.width) * mapped.width,
                y:
                  mapped.y +
                  mapped.height -
                  (point.y / asset.height) * mapped.height,
              }))
              const color = hexToRgb(stroke.color)
              const strokeWidth = Math.max(
                0.7,
                stroke.width * (mapped.width / Math.max(asset.width, 1)),
              )
              const path = formatSvgPath(points)
              if (path) {
                page.drawSvgPath(path, {
                  x: 0,
                  y: 0,
                  borderColor: rgb(color.r, color.g, color.b),
                  borderWidth: strokeWidth,
                })
              }
            }
          }
        }
      }

      // ===== TEXT =====
      if (pageData.texts && pageData.texts.length > 0) {
        for (const textElement of pageData.texts) {
          const mapped = mapElementRect(
            textElement,
            { width: canvasWidth, height: canvasHeight },
            { width: pageWidth, height: pageHeight },
            useTransform ? metrics?.transform : undefined,
          )

          const font = await pdfDoc.embedFont(
            getPdfStandardFont(
              textElement.fontFamily ?? "Arial",
              textElement.bold,
            ),
          )

          const scaledFontSize = textElement.fontSize * mapped.scale
          const color = hexToRgb(textElement.color)
          const padding = 4 * mapped.scale
          const transparentBorder = EDITOR_TEXT_BORDER_WIDTH * mapped.scale
          const contentInset = padding + transparentBorder
          const absoluteWidth = Math.max(0, mapped.width - contentInset * 2)
          const absoluteHeight = Math.max(0, mapped.height - contentInset * 2)
          const lineHeight = Math.max(1, scaledFontSize * 1.2)

          const content = normalizeLineBreaks(textElement.content || "")
          const lines = wrapText(content, font, scaledFontSize, absoluteWidth)
          const maxLines =
            lineHeight > 0 ? Math.floor(absoluteHeight / lineHeight) : 0
          const visibleLines = maxLines > 0 ? lines.slice(0, maxLines) : []

          // The editor renders text boxes with a 2px visual border.
          // Export reserves that space as a transparent inset so text
          // lands in the same visual position it had during editing.
          const topY = mapped.y + mapped.height - contentInset
          const baselineY = topY - scaledFontSize

          visibleLines.forEach((line, index) => {
            const lineWidth = font.widthOfTextAtSize(line, scaledFontSize)
            let finalX = mapped.x + contentInset

            switch (textElement.textAlign) {
              case "center":
                finalX =
                  mapped.x + contentInset + (absoluteWidth - lineWidth) / 2
                break
              case "right":
                finalX = mapped.x + contentInset + absoluteWidth - lineWidth
                break
              case "justify":
              case "left":
              default:
                break
            }

            page.drawText(line, {
              x: finalX,
              y: baselineY - index * lineHeight,
              size: scaledFontSize,
              font,
              color: rgb(color.r, color.g, color.b),
            })
          })
        }
      }

      // ===== PDF TEXT REPLACEMENTS =====
      if (pageData.textReplacements && pageData.textReplacements.length > 0) {
        for (const replacement of pageData.textReplacements) {
          const mapped = mapElementRect(
            replacement,
            { width: canvasWidth, height: canvasHeight },
            { width: pageWidth, height: pageHeight },
            useTransform ? metrics?.transform : undefined,
          )
          const mappedSourceRect = mapElementRect(
            {
              x: replacement.sourceX ?? replacement.x,
              y: replacement.sourceY ?? replacement.y,
              width: replacement.sourceWidth ?? replacement.width,
              height: replacement.sourceHeight ?? replacement.height,
            },
            { width: canvasWidth, height: canvasHeight },
            { width: pageWidth, height: pageHeight },
            useTransform ? metrics?.transform : undefined,
          )

          const font = await pdfDoc.embedFont(
            getPdfStandardFont(
              replacement.fontFamily ?? "Arial",
              replacement.bold,
              replacement.italic,
            ),
          )
          const color = hexToRgb(replacement.color)
          const scaledFontSize = replacement.fontSize * mapped.scale
          const scaledLineHeight = Math.max(
            1,
            replacement.lineHeight * mapped.scale,
          )
          const scaledBaselineOffset = Math.max(
            0,
            Math.min(
              mapped.height,
              Math.max(
                scaledFontSize * 0.65,
                replacement.baselineOffset * mapped.scale,
              ),
            ),
          )
          const absoluteWidth = Math.max(0, mapped.width)
          const absoluteHeight = Math.max(0, mapped.height)

          if (
            replacement.maskEnabled &&
            !isTransparentColor(replacement.maskColor)
          ) {
            const mask = hexToRgb(replacement.maskColor)

            page.drawRectangle({
              x: mappedSourceRect.x,
              y: mappedSourceRect.y,
              width: mappedSourceRect.width,
              height: mappedSourceRect.height,
              color: rgb(mask.r, mask.g, mask.b),
            })
          }

          if (!isTransparentColor(replacement.backgroundColor)) {
            const background = hexToRgb(replacement.backgroundColor)

            page.drawRectangle({
              x: mapped.x,
              y: mapped.y,
              width: mapped.width,
              height: mapped.height,
              color: rgb(background.r, background.g, background.b),
            })
          }

          const lines = wrapText(
            normalizeLineBreaks(replacement.replacementText || ""),
            font,
            scaledFontSize,
            absoluteWidth,
          )
          const maxLines =
            scaledLineHeight > 0
              ? Math.floor(absoluteHeight / scaledLineHeight)
              : 0
          const visibleLines = maxLines > 0 ? lines.slice(0, maxLines) : []
          const baselineY = mapped.y + mapped.height - scaledBaselineOffset

          visibleLines.forEach((line, index) => {
            const lineWidth = font.widthOfTextAtSize(line, scaledFontSize)
            let finalX = mapped.x

            switch (replacement.textAlign) {
              case "center":
                finalX = mapped.x + (absoluteWidth - lineWidth) / 2
                break
              case "right":
                finalX = mapped.x + absoluteWidth - lineWidth
                break
              case "left":
              default:
                break
            }

            page.drawText(line, {
              x: finalX,
              y: baselineY - index * scaledLineHeight,
              size: scaledFontSize,
              font,
              color: rgb(color.r, color.g, color.b),
            })
          })
        }
      }
    }

    const finalBytes = await pdfDoc.save()
    if (options.profile === "email") {
      return rasterizeForEmail(
        finalBytes,
        options.emailDpi,
        options.emailQuality,
      )
    }
    return finalBytes
  } catch (error) {
    console.error("Failed to export PDF:", error)
    throw error
  }
}

export async function exportEditablePDF(
  originalPdfSources: ArrayBuffer[],
  documentState: DocumentState,
  serializedState: string,
): Promise<Uint8Array> {
  const finalPdf = await exportFinalPDF(originalPdfSources, documentState)
  const pdfDoc = await PDFDocument.load(finalPdf)

  await pdfDoc.attach(
    encodeStringAsUtf8(serializedState),
    PIDIEF_STATE_ATTACHMENT_NAME,
    {
      mimeType: "application/json",
      description: "PIDIEF editable state",
      creationDate: new Date(),
      modificationDate: new Date(),
    },
  )

  return pdfDoc.save()
}

/**
 * Helper function to normalize coordinates from absolute pixels to percentages.
 * This ensures coordinates are independent of page dimensions.
 *
 * @param absoluteX - X coordinate in pixels
 * @param absoluteY - Y coordinate in pixels
 * @param pageWidth - Page width in pixels
 * @param pageHeight - Page height in pixels
 * @returns Normalized coordinates (0-1)
 */
export function normalizeCoordinates(
  absoluteX: number,
  absoluteY: number,
  pageWidth: number,
  pageHeight: number,
): { normalizedX: number; normalizedY: number } {
  return {
    normalizedX: absoluteX / pageWidth,
    normalizedY: absoluteY / pageHeight,
  }
}

/**
 * Helper function to denormalize coordinates from percentages to absolute pixels.
 *
 * @param normalizedX - X coordinate as percentage (0-1)
 * @param normalizedY - Y coordinate as percentage (0-1)
 * @param pageWidth - Page width in pixels
 * @param pageHeight - Page height in pixels
 * @returns Absolute coordinates in pixels
 */
export function denormalizeCoordinates(
  normalizedX: number,
  normalizedY: number,
  pageWidth: number,
  pageHeight: number,
): { absoluteX: number; absoluteY: number } {
  return {
    absoluteX: normalizedX * pageWidth,
    absoluteY: normalizedY * pageHeight,
  }
}

/**
 * Converts canvas coordinates (top-left origin) to PDF coordinates (bottom-left origin).
 *
 * @param canvasY - Y coordinate in canvas system
 * @param elementHeight - Height of the element
 * @param pageHeight - Page height
 * @returns Y coordinate in PDF system
 */
export function canvasToPdfY(
  canvasY: number,
  elementHeight: number,
  pageHeight: number,
): number {
  return pageHeight - canvasY - elementHeight
}

function mapElementRect(
  element: { x: number; y: number; width: number; height: number },
  canvasSize: { width: number; height: number },
  pageSize: { width: number; height: number },
  transform?: number[],
): { x: number; y: number; width: number; height: number; scale: number } {
  if (transform && transform.length === 6) {
    const inverse = invertTransform(transform)
    const topLeft = applyTransform(inverse, element.x, element.y)
    const bottomRight = applyTransform(
      inverse,
      element.x + element.width,
      element.y + element.height,
    )

    const x = Math.min(topLeft.x, bottomRight.x)
    const y = Math.min(topLeft.y, bottomRight.y)
    const width = Math.abs(bottomRight.x - topLeft.x)
    const height = Math.abs(bottomRight.y - topLeft.y)

    const scaleX = element.width ? width / element.width : 1
    const scaleY = element.height ? height / element.height : 1
    const scale =
      Number.isFinite(scaleX) && Number.isFinite(scaleY)
        ? (scaleX + scaleY) / 2
        : Number.isFinite(scaleX)
          ? scaleX
          : scaleY

    return {
      x,
      y,
      width,
      height,
      scale: Number.isFinite(scale) && scale > 0 ? scale : 1,
    }
  }

  const normalizedX = element.x / canvasSize.width
  const normalizedY = element.y / canvasSize.height
  const normalizedWidth = element.width / canvasSize.width
  const normalizedHeight = element.height / canvasSize.height

  const absoluteX = normalizedX * pageSize.width
  const absoluteY = normalizedY * pageSize.height
  const absoluteWidth = normalizedWidth * pageSize.width
  const absoluteHeight = normalizedHeight * pageSize.height

  return {
    x: absoluteX,
    y: canvasToPdfY(absoluteY, absoluteHeight, pageSize.height),
    width: absoluteWidth,
    height: absoluteHeight,
    scale: pageSize.height / canvasSize.height,
  }
}

function applyTransform(
  matrix: number[],
  x: number,
  y: number,
): { x: number; y: number } {
  return {
    x: matrix[0] * x + matrix[2] * y + matrix[4],
    y: matrix[1] * x + matrix[3] * y + matrix[5],
  }
}

function invertTransform(matrix: number[]): number[] {
  const [a, b, c, d, e, f] = matrix
  const det = a * d - b * c
  if (!det) {
    return [1, 0, 0, 1, 0, 0]
  }
  const invDet = 1 / det
  return [
    d * invDet,
    -b * invDet,
    -c * invDet,
    a * invDet,
    (c * f - d * e) * invDet,
    (b * e - a * f) * invDet,
  ]
}

function getCanvasSize(
  metrics: { width: number; height: number } | undefined,
  fallback: { width: number; height: number },
  legacy: boolean,
): { width: number; height: number } {
  const DEFAULT_WIDTH = 612
  const DEFAULT_HEIGHT = 792

  if (legacy) {
    if (metrics?.width && metrics?.height) {
      const width = DEFAULT_WIDTH
      const height = (metrics.height / metrics.width) * width
      return { width, height }
    }

    return { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }
  }

  if (metrics?.width && metrics?.height) {
    return { width: metrics.width, height: metrics.height }
  }

  return fallback.width && fallback.height
    ? fallback
    : { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT }
}

/**
 * Converts hex color to RGB values for pdf-lib.
 *
 * @param hex - Hex color string (e.g., "#ff0000" or "#f00")
 * @returns RGB object with values 0-1
 */
function hexToRgb(hex: string): { r: number; g: number; b: number } {
  // Remove # if present
  hex = hex.replace(/^#/, "")

  // Expand shorthand form (e.g., "f00" to "ff0000")
  if (hex.length === 3) {
    hex = hex
      .split("")
      .map((char) => char + char)
      .join("")
  }

  const r = Number.parseInt(hex.substring(0, 2), 16) / 255
  const g = Number.parseInt(hex.substring(2, 4), 16) / 255
  const b = Number.parseInt(hex.substring(4, 6), 16) / 255

  return { r, g, b }
}

function isTransparentColor(color: string | undefined): boolean {
  return !color || color.toLowerCase() === "transparent"
}

function normalizeLineBreaks(value: string): string {
  return value.replace(/\r\n/g, "\n")
}

function wrapText(
  text: string,
  font: { widthOfTextAtSize: (text: string, size: number) => number },
  size: number,
  maxWidth: number,
): string[] {
  if (!text) return []
  if (maxWidth <= 0) return text.split("\n")

  const lines: string[] = []
  const paragraphs = text.split("\n")

  for (const paragraph of paragraphs) {
    if (!paragraph) {
      lines.push("")
      continue
    }

    const words = paragraph.split(/\s+/)
    let line = ""

    for (const word of words) {
      const testLine = line ? `${line} ${word}` : word

      if (font.widthOfTextAtSize(testLine, size) <= maxWidth) {
        line = testLine
        continue
      }

      if (line) {
        lines.push(line)
      }

      if (font.widthOfTextAtSize(word, size) <= maxWidth) {
        line = word
        continue
      }

      let chunk = ""
      for (const char of word) {
        const testChunk = chunk + char
        if (font.widthOfTextAtSize(testChunk, size) <= maxWidth) {
          chunk = testChunk
        } else {
          if (chunk) lines.push(chunk)
          chunk = char
        }
      }
      line = chunk
    }

    lines.push(line)
  }

  return lines
}
