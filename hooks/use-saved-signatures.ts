"use client"

import { useCallback, useSyncExternalStore } from "react"
import type { SignatureAsset } from "@/types/pdf"
import {
  SAVED_SIGNATURES_KEY,
  addSavedSignature,
  readSavedSignatures,
  removeSavedSignature,
  writeSavedSignatures,
} from "@/lib/saved-signatures"

const EMPTY: SignatureAsset[] = []
const listeners = new Set<() => void>()
let cachedRaw: string | null = null
let cachedList: SignatureAsset[] = EMPTY

function subscribe(listener: () => void) {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === SAVED_SIGNATURES_KEY || event.key === null) listener()
  }
  window.addEventListener("storage", onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", onStorage)
  }
}

function getSnapshot(): SignatureAsset[] {
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(SAVED_SIGNATURES_KEY)
  } catch {
    return EMPTY
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw
    cachedList = readSavedSignatures(window.localStorage)
  }
  return cachedList
}

function commit(next: SignatureAsset[]): boolean {
  if (!writeSavedSignatures(window.localStorage, next)) return false
  listeners.forEach((listener) => listener())
  return true
}

/** Signatures the user chose to keep in this browser's localStorage. */
export function useSavedSignatures() {
  const saved = useSyncExternalStore(subscribe, getSnapshot, () => EMPTY)

  const save = useCallback(
    (asset: SignatureAsset) =>
      commit(
        addSavedSignature(readSavedSignatures(window.localStorage), asset),
      ),
    [],
  )

  const remove = useCallback(
    (id: string) =>
      commit(
        removeSavedSignature(readSavedSignatures(window.localStorage), id),
      ),
    [],
  )

  return { saved, save, remove }
}
