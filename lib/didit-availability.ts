import { isDiditConfigured } from '@/lib/didit'
import { getContingency } from '@/lib/ops-flags'

export const DIDIT_UNAVAILABLE_MESSAGE =
  'La verificación automática de identidad no está disponible por el momento. Podés enviar tu alta a revisión manual: el equipo valida tu identidad con tus documentos.'

/** Didit disponible = configurado y sin contingencia de identidad activa. */
export async function diditAvailable(): Promise<boolean> {
  if (!isDiditConfigured()) return false
  return !(await getContingency()).identity
}
