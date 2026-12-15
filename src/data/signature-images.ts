/** Drawn signature images by quote id: the one drawn on this page, or the one saved on the server (short-lived URL). */
const SIGNATURE_IMAGES: Record<string, string> = {}
export const signatureImage = (id: string): string | undefined => SIGNATURE_IMAGES[id]
export function saveSignatureImage(id: string, dataUrl?: string) {
  if (dataUrl) SIGNATURE_IMAGES[id] = dataUrl
}
