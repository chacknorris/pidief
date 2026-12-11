/// <reference types="vitest" />

import { describe, expect, it } from "vitest"
import {
  SAVED_SIGNATURES_KEY,
  addSavedSignature,
  readSavedSignatures,
  removeSavedSignature,
  writeSavedSignatures,
} from "./saved-signatures"
import type { SignatureAsset } from "../types/pdf"

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    data,
  }
}

const drawn: SignatureAsset = {
  id: "a",
  name: "Mi firma",
  source: "draw",
  width: 100,
  height: 40,
  strokes: [{ color: "#000", width: 3, points: [{ x: 1, y: 2 }] }],
}

const image: SignatureAsset = {
  id: "b",
  name: "Escaneada",
  source: "image",
  width: 200,
  height: 80,
  src: "data:image/png;base64,AAAA",
  mimeType: "image/png",
}

describe("saved signatures", () => {
  it("round-trips signatures through storage", () => {
    const storage = memoryStorage()
    expect(writeSavedSignatures(storage, [drawn, image])).toBe(true)
    expect(readSavedSignatures(storage)).toEqual([drawn, image])
  })

  it("ignores corrupt or invalid entries", () => {
    const storage = memoryStorage()
    storage.setItem(SAVED_SIGNATURES_KEY, "{not json")
    expect(readSavedSignatures(storage)).toEqual([])

    storage.setItem(
      SAVED_SIGNATURES_KEY,
      JSON.stringify([drawn, { id: "x", source: "image" }, null]),
    )
    expect(readSavedSignatures(storage)).toEqual([drawn])
  })

  it("reports a failed write instead of throwing", () => {
    const storage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError")
      },
    }
    expect(writeSavedSignatures(storage, [image])).toBe(false)
  })

  it("adds without duplicating and removes by id", () => {
    const list = addSavedSignature(addSavedSignature([drawn], image), drawn)
    expect(list.map((item) => item.id)).toEqual(["b", "a"])
    expect(removeSavedSignature(list, "b")).toEqual([drawn])
  })
})
