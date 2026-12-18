/**
 * Errores de la API móvil: estado HTTP y texto seguro para el cliente.
 *
 * Las rutas devolvían `err.message` tal cual. Un fallo de base de datos (drizzle: "Failed query: select ... params: ...")
 * o de red/proveedor llegaba al cliente con consultas, parámetros o nombres de tablas. Los mensajes de negocio
 * ("Préstamo no encontrado", "Score inválido") siguen pasando; lo que parece técnico se reemplaza por un texto
 * genérico y el detalle queda solo en el log del servidor.
 */

export const GENERIC_ERROR_MESSAGE = 'No pudimos completar la operación. Intentá de nuevo en unos minutos.'

const TECHNICAL_PATTERNS: RegExp[] = [
  /failed query/i,
  /\bparams?:/i,
  /\b(select|insert|update|delete)\b[\s\S]{0,40}\b(from|into|set)\b/i,
  /\b(relation|column|constraint|schema|table)\b.*\b(does not exist|violates|already exists)\b/i,
  /duplicate key/i,
  /violates (foreign key|unique|not-null|check)/i,
  /\b(ECONN\w*|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EPIPE)\b/,
  /\bat\s+\S+\s+\(.*:\d+:\d+\)/,
  /\b(postgres|neon|drizzle|pg_)\b/i,
  /(api[_-]?key|secret|token)\s*[:=]/i,
  /https?:\/\/\S+/i,
]

/** Un mensaje de negocio es corto y legible; lo técnico o larguísimo no se expone. */
export function isSafeClientMessage(message: string): boolean {
  const text = message.trim()
  if (!text || text.length > 240) return false
  return !TECHNICAL_PATTERNS.some((re) => re.test(text))
}

export function mobileErrorStatus(message: string): number {
  if (/unauthor/i.test(message) || message === 'unauthorized') return 401
  if (/No autorizado/i.test(message)) return 403
  return 400
}

export function mobileErrorPayload(err: unknown): { message: string; status: number } {
  const raw = err instanceof Error ? err.message : 'error'
  const status = mobileErrorStatus(raw)
  if (isSafeClientMessage(raw)) return { message: raw, status }
  console.error('[mobile-api] error no expuesto:', raw.slice(0, 500))
  return { message: GENERIC_ERROR_MESSAGE, status: status === 400 ? 500 : status }
}
