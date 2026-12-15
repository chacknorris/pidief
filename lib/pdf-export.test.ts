/// <reference types="vitest" />

import { describe, expect, it } from "vitest"
import {
  decodePDFRawStream,
  PDFArray,
  PDFDocument,
  PDFRawStream,
} from "pdf-lib"
import {
  canvasToPdfY,
  denormalizeCoordinates,
  exportFinalPDF,
  normalizeCoordinates,
} from "./pdf-export"
import type { DocumentState } from "../types/pdf"

function toArrayBuffer(uint8: Uint8Array): ArrayBuffer {
  return uint8.buffer.slice(
    uint8.byteOffset,
    uint8.byteOffset + uint8.byteLength,
  ) as ArrayBuffer
}

describe("pdf-export helpers", () => {
  it("normalizes and denormalizes coordinates reversibly", () => {
    const { normalizedX, normalizedY } = normalizeCoordinates(
      306,
      396,
      612,
      792,
    )
    expect(normalizedX).toBeCloseTo(0.5)
    expect(normalizedY).toBeCloseTo(0.5)

    const { absoluteX, absoluteY } = denormalizeCoordinates(
      normalizedX,
      normalizedY,
      612,
      792,
    )
    expect(absoluteX).toBeCloseTo(306)
    expect(absoluteY).toBeCloseTo(396)
  })

  it("converts canvas Y to PDF coordinates (top-left → bottom-left)", () => {
    const pdfY = canvasToPdfY(100, 20, 400)
    expect(pdfY).toBe(280) // 400 - 100 - 20
  })
})

describe("exportFinalPDF", () => {
  it("respects pageIndex and pageOrder when copying the source PDF", async () => {
    const source = await PDFDocument.create()
    source.addPage([200, 300]) // page 0
    source.addPage([300, 400]) // page 1
    const sourceBytes = await source.save()

    const state: DocumentState = {
      document: {
        name: "test.pdf",
        createdAt: new Date().toISOString(),
        pageOrder: ["page-b", "page-a"], // reverse order
      },
      pages: {
        "page-a": {
          texts: [],
          highlights: [],
          arrows: [],
          images: [],
          textReplacements: [],
          extractedTextBlocks: [],
          footer: { number: "", detail: "" },
        },
        "page-b": {
          texts: [],
          highlights: [],
          arrows: [],
          images: [],
          textReplacements: [],
          extractedTextBlocks: [],
          footer: { number: "", detail: "" },
        },
      },
      pagination: {
        enabled: false,
        position: "bottom-center",
        startAt: 1,
        backgroundBox: false,
      },
      language: "en",
      coordinateSpace: "pdf",
      originalPdfBytes: toArrayBuffer(sourceBytes),
      originalPdfSources: [toArrayBuffer(sourceBytes)],
      pageMetrics: {
        "page-a": { width: 200, height: 300, pageIndex: 0, sourceIndex: 0 },
        "page-b": { width: 300, height: 400, pageIndex: 1, sourceIndex: 0 },
      },
    }

    const exportedBytes = await exportFinalPDF(
      [state.originalPdfSources[0]],
      state,
    )
    const exported = await PDFDocument.load(exportedBytes)
    const pages = exported.getPages()

    expect(pages).toHaveLength(2)

    // First page should come from pageIndex 1 (300x400)
    const size0 = pages[0].getSize()
    expect(size0.width).toBeCloseTo(300)
    expect(size0.height).toBeCloseTo(400)

    // Second page should come from pageIndex 0 (200x300)
    const size1 = pages[1].getSize()
    expect(size1.width).toBeCloseTo(200)
    expect(size1.height).toBeCloseTo(300)
  })

  it("exports only the selected pages, in document order", async () => {
    const source = await PDFDocument.create()
    source.addPage([100, 100])
    source.addPage([200, 200])
    source.addPage([300, 300])
    const sourceBytes = toArrayBuffer(await source.save())
    const emptyPage = {
      texts: [],
      highlights: [],
      arrows: [],
      images: [],
      textReplacements: [],
      extractedTextBlocks: [],
      footer: { number: "", detail: "" },
    }
    const state: DocumentState = {
      document: {
        name: "test.pdf",
        createdAt: new Date().toISOString(),
        pageOrder: ["p1", "p2", "p3"],
      },
      pages: { p1: emptyPage, p2: emptyPage, p3: emptyPage },
      pagination: {
        enabled: true,
        position: "bottom-center",
        startAt: 1,
        backgroundBox: false,
      },
      language: "en",
      coordinateSpace: "pdf",
      originalPdfBytes: sourceBytes,
      originalPdfSources: [sourceBytes],
      pageMetrics: {
        p1: { width: 100, height: 100, pageIndex: 0, sourceIndex: 0 },
        p2: { width: 200, height: 200, pageIndex: 1, sourceIndex: 0 },
        p3: { width: 300, height: 300, pageIndex: 2, sourceIndex: 0 },
      },
    }

    const exported = await PDFDocument.load(
      await exportFinalPDF([sourceBytes], state, { pageIds: ["p3", "p1"] }),
    )
    const sizes = exported.getPages().map((page) => page.getSize().width)
    expect(sizes).toEqual([100, 300])

    await expect(
      exportFinalPDF([sourceBytes], state, { pageIds: [] }),
    ).rejects.toThrow()
  })

  it("supports merging pages from multiple PDF sources", async () => {
    const srcA = await PDFDocument.create()
    srcA.addPage([200, 300])
    const bytesA = await srcA.save()

    const srcB = await PDFDocument.create()
    srcB.addPage([400, 500])
    const bytesB = await srcB.save()

    const state: DocumentState = {
      document: {
        name: "merge.pdf",
        createdAt: new Date().toISOString(),
        pageOrder: ["page-a", "page-b"],
      },
      pages: {
        "page-a": {
          texts: [],
          highlights: [],
          arrows: [],
          images: [],
          textReplacements: [],
          extractedTextBlocks: [],
          footer: { number: "", detail: "" },
        },
        "page-b": {
          texts: [],
          highlights: [],
          arrows: [],
          images: [],
          textReplacements: [],
          extractedTextBlocks: [],
          footer: { number: "", detail: "" },
        },
      },
      pagination: {
        enabled: false,
        position: "bottom-center",
        startAt: 1,
        backgroundBox: false,
      },
      language: "en",
      coordinateSpace: "pdf",
      originalPdfBytes: toArrayBuffer(bytesA),
      originalPdfSources: [toArrayBuffer(bytesA), toArrayBuffer(bytesB)],
      pageMetrics: {
        "page-a": { width: 200, height: 300, pageIndex: 0, sourceIndex: 0 },
        "page-b": { width: 400, height: 500, pageIndex: 0, sourceIndex: 1 },
      },
    }

    const exportedBytes = await exportFinalPDF(state.originalPdfSources, state)
    const exported = await PDFDocument.load(exportedBytes)
    const pages = exported.getPages()

    expect(pages).toHaveLength(2)
    expect(pages[0].getWidth()).toBeCloseTo(200)
    expect(pages[0].getHeight()).toBeCloseTo(300)
    expect(pages[1].getWidth()).toBeCloseTo(400)
    expect(pages[1].getHeight()).toBeCloseTo(500)
  })

  it("exports text replacements with transparent background", async () => {
    const source = await PDFDocument.create()
    source.addPage([200, 300])
    const sourceBytes = await source.save()
    const buffer = toArrayBuffer(sourceBytes)

    const state: DocumentState = {
      document: {
        name: "transparent-text.pdf",
        createdAt: new Date().toISOString(),
        pageOrder: ["page-1"],
      },
      pages: {
        "page-1": {
          texts: [],
          highlights: [],
          arrows: [],
          images: [],
          textReplacements: [
            {
              id: "replacement-1",
              type: "pdf-text-replacement",
              sourceBlockId: "block-1",
              sourceText: "Neto",
              replacementText: "Néto",
              x: 20,
              y: 30,
              width: 60,
              height: 14,
              sourceX: 20,
              sourceY: 30,
              sourceWidth: 60,
              sourceHeight: 14,
              fontFamily: "Arial",
              fontSize: 12,
              lineHeight: 14,
              baselineOffset: 10,
              color: "#000000",
              bold: false,
              italic: false,
              textAlign: "left",
              backgroundColor: "transparent",
              maskEnabled: true,
              maskColor: "#ffffff",
            },
          ],
          extractedTextBlocks: [],
          footer: { number: "", detail: "" },
        },
      },
      pagination: {
        enabled: false,
        position: "bottom-center",
        startAt: 1,
        backgroundBox: false,
      },
      language: "en",
      coordinateSpace: "pdf",
      originalPdfBytes: buffer,
      originalPdfSources: [buffer],
      pageMetrics: {
        "page-1": { width: 200, height: 300, pageIndex: 0, sourceIndex: 0 },
      },
    }

    const exportedBytes = await exportFinalPDF(state.originalPdfSources, state)
    const exported = await PDFDocument.load(exportedBytes)

    expect(exported.getPageCount()).toBe(1)
  })

  it("exports a drawn signature as vector paths", async () => {
    const source = await PDFDocument.create()
    source.addPage([200, 300])
    const sourceBytes = await source.save()
    const buffer = toArrayBuffer(sourceBytes)

    const state: DocumentState = {
      document: {
        name: "signed.pdf",
        createdAt: new Date().toISOString(),
        pageOrder: ["page-1"],
      },
      pages: {
        "page-1": {
          texts: [],
          highlights: [],
          arrows: [],
          images: [],
          signatures: [
            {
              id: "signature-1",
              type: "signature",
              x: 20,
              y: 30,
              width: 100,
              height: 50,
              assetId: "asset-1",
              lockedAspectRatio: true,
            },
          ],
          textReplacements: [],
          extractedTextBlocks: [],
          footer: { number: "", detail: "" },
        },
      },
      pagination: {
        enabled: false,
        position: "bottom-center",
        startAt: 1,
        backgroundBox: false,
      },
      language: "en",
      coordinateSpace: "pdf",
      originalPdfBytes: buffer,
      originalPdfSources: [buffer],
      pageMetrics: {
        "page-1": { width: 200, height: 300, pageIndex: 0, sourceIndex: 0 },
      },
      signatureAssets: [
        {
          id: "asset-1",
          name: "Firma",
          source: "draw",
          width: 100,
          height: 50,
          strokes: [
            {
              color: "#000000",
              width: 3,
              points: [
                { x: 10, y: 35 },
                { x: 40, y: 10 },
                { x: 90, y: 35 },
              ],
            },
          ],
        },
      ],
    }

    const exportedBytes = await exportFinalPDF(state.originalPdfSources, state)
    const exported = await PDFDocument.load(exportedBytes)

    expect(exported.getPageCount()).toBe(1)
    expect(exportedBytes.length).toBeGreaterThan(sourceBytes.length)

    // The stroke must land inside the page. drawSvgPath mirrors the y axis,
    // so a path emitted in plain PDF coordinates ends up below the page.
    const contents = exported.getPage(0).node.Contents()
    const refs = contents instanceof PDFArray ? contents.asArray() : [contents]
    const overlay = refs
      .map((ref) => {
        const stream = exported.context.lookup(ref) as PDFRawStream
        return new TextDecoder("latin1").decode(
          decodePDFRawStream(stream).decode(),
        )
      })
      .find((text) => / m\n/.test(text))
    expect(overlay).toBeDefined()

    const mirrored = /1 0 0 -1 0 0 cm/.test(overlay!)
    const [, moveX, moveY] = overlay!.match(/(-?[\d.]+) (-?[\d.]+) m\n/)!
    // Asset point (10, 35) inside a 100x50 box placed at canvas (20, 30)
    // on a 200x300 page: x = 20 + 10, y = 300 - 30 - 35.
    expect(Number(moveX)).toBeCloseTo(30)
    expect(Number(moveY) * (mirrored ? -1 : 1)).toBeCloseTo(235)
  })
})
