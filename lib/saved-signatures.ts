import type { SignatureAsset } from "@/types/pdf"

export const SAVED_SIGNATURES_KEY = "pidief.savedSignatures.v1"

type StorageLike = Pick<Storage, "getItem" | "setItem">

function isValidAsset(value: unknown): value is SignatureAsset {
  if (!value || typeof value !== "object") return false
  const asset = value as Partial<SignatureAsset>
  if (typeof asset.id !== "string" || typeof asset.name !== "string")
    return false
  if (typeof asset.width !== "number" || typeof asset.height !== "number")
    return false
  if (asset.source === "draw") return Array.isArray(asset.strokes)
  if (asset.source === "image") return typeof asset.src === "string"
  return false
}

export function readSavedSignatures(storage: StorageLike): SignatureAsset[] {
  try {
    const raw = storage.getItem(SAVED_SIGNATURES_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isValidAsset) : []
  } catch {
    return []
  }
}

/** Persists the list. Returns false when the browser refuses (e.g. quota). */
export function writeSavedSignatures(
  storage: StorageLike,
  assets: SignatureAsset[],
): boolean {
  try {
    storage.setItem(SAVED_SIGNATURES_KEY, JSON.stringify(assets))
    return true
  } catch {
    return false
  }
}

export function addSavedSignature(
  list: SignatureAsset[],
  asset: SignatureAsset,
): SignatureAsset[] {
  return [...list.filter((item) => item.id !== asset.id), asset]
}

export function removeSavedSignature(
  list: SignatureAsset[],
  id: string,
): SignatureAsset[] {
  return list.filter((item) => item.id !== id)
}
