import { describe, expect, it } from "vitest"
import {
  formatPageRanges,
  pageRangesFileSuffix,
  parsePageRanges,
} from "./page-selection"

describe("parsePageRanges", () => {
  it("parses single pages and ranges, sorted and unique", () => {
    expect(parsePageRanges("7, 1-3, 2", 10)).toEqual({
      ok: true,
      pages: [1, 2, 3, 7],
    })
  })

  it("accepts reversed ranges and whitespace separators", () => {
    expect(parsePageRanges("5-3 9", 10)).toEqual({
      ok: true,
      pages: [3, 4, 5, 9],
    })
  })

  it("tolerates spaces around dashes", () => {
    expect(parsePageRanges("1 - 3", 10)).toEqual({ ok: true, pages: [1, 2, 3] })
  })

  it("returns an empty selection for blank input", () => {
    expect(parsePageRanges("  ", 10)).toEqual({ ok: true, pages: [] })
  })

  it("rejects out-of-range and malformed tokens", () => {
    expect(parsePageRanges("1, 12", 10)).toEqual({
      ok: false,
      invalidToken: "12",
    })
    expect(parsePageRanges("0", 10)).toEqual({ ok: false, invalidToken: "0" })
    expect(parsePageRanges("a-3", 10)).toEqual({
      ok: false,
      invalidToken: "a-3",
    })
  })
})

describe("formatPageRanges", () => {
  it("collapses consecutive pages into ranges", () => {
    expect(formatPageRanges([7, 1, 2, 3, 10, 11])).toBe("1-3, 7, 10-11")
    expect(formatPageRanges([])).toBe("")
  })

  it("builds a file-name suffix", () => {
    expect(pageRangesFileSuffix([1, 2, 3, 7])).toBe("p1-3_7")
  })
})
