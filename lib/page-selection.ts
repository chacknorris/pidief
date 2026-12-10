/**
 * Helpers for the "export selected pages" flow. Page numbers are 1-based and
 * refer to the current page order shown in the editor.
 */

export type PageRangeParseResult =
  | { ok: true; pages: number[] }
  | { ok: false; invalidToken: string }

/** Parses input such as "1-3, 7, 10-12" into sorted, unique page numbers. */
export function parsePageRanges(
  input: string,
  totalPages: number,
): PageRangeParseResult {
  const pages = new Set<number>()
  const tokens = input
    .replace(/\s*-\s*/g, "-")
    .split(/[,;\s]+/)
    .map((token) => token.trim())
    .filter(Boolean)

  for (const token of tokens) {
    const match = /^(\d+)(?:-(\d+))?$/.exec(token)
    if (!match) return { ok: false, invalidToken: token }

    const start = Number(match[1])
    const end = match[2] === undefined ? start : Number(match[2])
    const low = Math.min(start, end)
    const high = Math.max(start, end)
    if (low < 1 || high > totalPages) return { ok: false, invalidToken: token }

    for (let page = low; page <= high; page++) pages.add(page)
  }

  return { ok: true, pages: [...pages].sort((a, b) => a - b) }
}

/** Formats page numbers back into a compact range string: [1,2,3,7] -> "1-3, 7". */
export function formatPageRanges(pages: number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b)
  const parts: string[] = []
  let index = 0

  while (index < sorted.length) {
    const start = sorted[index]
    let end = start
    while (sorted[index + 1] === end + 1) {
      index++
      end = sorted[index]
    }
    parts.push(start === end ? String(start) : `${start}-${end}`)
    index++
  }

  return parts.join(", ")
}

/** File-name friendly suffix for a selection: [1,2,3,7] -> "p1-3_7". */
export function pageRangesFileSuffix(pages: number[]): string {
  return `p${formatPageRanges(pages).replace(/, /g, "_")}`
}
