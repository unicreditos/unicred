/**
 * Tipo real de un archivo según sus primeros bytes (sin dependencias). El Content-Type que manda el navegador
 * lo declara quien sube el archivo: no sirve como prueba. Se usa en comprobantes y documentos de expediente.
 */
export type SniffedMime = 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp'

const at = (b: Uint8Array, sig: number[], offset = 0) => b.length >= offset + sig.length && sig.every((v, i) => b[offset + i] === v)

export function sniffMime(b: Uint8Array): SniffedMime | null {
  if (at(b, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf' // %PDF-
  if (at(b, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (at(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (at(b, [0x52, 0x49, 0x46, 0x46]) && at(b, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp'
  return null
}

/** Normaliza el tipo declarado ("image/png; charset=binary", "image/jpg"). */
export function normalizeDeclaredMime(value: string): string {
  const base = String(value ?? '').split(';')[0].trim().toLowerCase()
  return base === 'image/jpg' ? 'image/jpeg' : base
}
