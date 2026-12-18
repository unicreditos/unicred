/**
 * Validación de archivos subidos desde la app móvil (sin dependencias, para probarla sin base de datos).
 *
 * El tipo (Content-Type) lo declara el cliente: no alcanza. Se verifica la firma binaria (magic bytes) del contenido
 * real, que el base64 sea válido y que el tamaño decodificado respete el tope. Así no se guarda como "PDF" un
 * ejecutable, un HTML ni un SVG con scripts.
 */
export const MOBILE_UPLOAD_MAX_BYTES = 4 * 1024 * 1024
export const MOBILE_UPLOAD_MAX_PENDING = 10
export const MOBILE_UPLOAD_MAX_FILES = 60

export const MOBILE_UPLOAD_MIME = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] as const
export type MobileUploadMime = (typeof MOBILE_UPLOAD_MIME)[number]

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

function startsWith(bytes: Uint8Array, sig: number[], offset = 0) {
  return sig.every((b, i) => bytes[offset + i] === b)
}

/** Tipo real según los primeros bytes, o null si no es ninguno de los permitidos. */
export function sniffUploadMime(bytes: Uint8Array): MobileUploadMime | null {
  if (bytes.length >= 5 && startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf' // %PDF-
  if (bytes.length >= 3 && startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg'
  if (bytes.length >= 8 && startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png'
  if (bytes.length >= 12 && startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) {
    return 'image/webp' // RIFF....WEBP
  }
  return null
}

export type UploadCheck = { ok: true; mime: MobileUploadMime; bytes: number } | { ok: false; message: string }

export function checkMobileUpload(declaredMime: string, dataBase64: string): UploadCheck {
  // El encabezado puede traer parámetros ("image/png; charset=binary") o el alias "image/jpg".
  const declaredRaw = String(declaredMime ?? '').split(';')[0].trim().toLowerCase()
  const declared = declaredRaw === 'image/jpg' ? 'image/jpeg' : declaredRaw
  if (!(MOBILE_UPLOAD_MIME as readonly string[]).includes(declared)) {
    return { ok: false, message: 'Solo se aceptan PDF, JPG, PNG o WEBP.' }
  }
  const data = String(dataBase64 ?? '')
  if (!data || data.length % 4 !== 0 || !BASE64.test(data)) {
    return { ok: false, message: 'El archivo está dañado o incompleto. Volvé a subirlo.' }
  }
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0
  const size = (data.length / 4) * 3 - padding
  if (size > MOBILE_UPLOAD_MAX_BYTES) return { ok: false, message: 'Archivo demasiado grande (máx. 4 MB).' }
  const head = Buffer.from(data.slice(0, 64), 'base64')
  const real = sniffUploadMime(head)
  if (!real || real !== declared) {
    return { ok: false, message: 'El contenido del archivo no coincide con su tipo. Subí un PDF, JPG, PNG o WEBP válido.' }
  }
  return { ok: true, mime: real, bytes: size }
}
