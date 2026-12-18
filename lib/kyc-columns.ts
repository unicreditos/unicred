import { getTableColumns, sql } from 'drizzle-orm'
import { kycVerification } from '@/lib/db/schema'

/**
 * Columnas de kyc_verification SIN las capturas (dniFrontImageUrl, dniBackImageUrl, selfieImageUrl, videoUrl).
 * Esas columnas guardan la foto/video en base64 (hasta ~1,5 MB por persona): leer la fila completa para mirar el estado
 * cuesta segundos y megabytes. Usar `db.select(kycLight)` salvo que de verdad se necesite el contenido de una captura.
 */
const { dniFrontImageUrl: _front, dniBackImageUrl: _back, selfieImageUrl: _selfie, videoUrl: _video, ...light } = getTableColumns(kycVerification)
void [_front, _back, _selfie, _video]
export const kycLight = light

/** ¿Hay captura guardada? Se calcula en la base con octet_length, que no lee ni descomprime el contenido. */
export const kycHasMedia = {
  hasFront: sql<boolean>`coalesce(octet_length(${kycVerification.dniFrontImageUrl}), 0) > 0`,
  hasBack: sql<boolean>`coalesce(octet_length(${kycVerification.dniBackImageUrl}), 0) > 0`,
  hasSelfie: sql<boolean>`coalesce(octet_length(${kycVerification.selfieImageUrl}), 0) > 0`,
  hasVideo: sql<boolean>`coalesce(octet_length(${kycVerification.videoUrl}), 0) > 0`,
}
