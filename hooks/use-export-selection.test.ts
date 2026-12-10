import { describe, expect, it } from "vitest"
import { togglePageSelection } from "./use-export-selection"

const order = ["a", "b", "c", "d", "e"]

describe("togglePageSelection", () => {
  it("toggles a single page and keeps document order", () => {
    expect(togglePageSelection(order, ["d"], "b")).toEqual(["b", "d"])
    expect(togglePageSelection(order, ["b", "d"], "b")).toEqual(["d"])
  })

  it("adds a range from the anchor in either direction", () => {
    expect(
      togglePageSelection(order, ["a"], "d", { range: true, anchorId: "b" }),
    ).toEqual(["a", "b", "c", "d"])
    expect(
      togglePageSelection(order, [], "b", { range: true, anchorId: "e" }),
    ).toEqual(["b", "c", "d", "e"])
  })

  it("falls back to a toggle when the anchor no longer exists", () => {
    expect(
      togglePageSelection(order, [], "c", { range: true, anchorId: "zz" }),
    ).toEqual(["c"])
  })
})
