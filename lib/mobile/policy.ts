/**
 * Política de la API móvil (sin dependencias, para poder probarla sin base de datos).
 *
 * La administración por Bearer JWT no pasa por el segundo factor del panel web, así que está apagada
 * salvo que se active a propósito con MOBILE_ADMIN_API=on.
 */
export function mobileAdminApiEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.MOBILE_ADMIN_API ?? 'off').trim().toLowerCase() === 'on'
}
