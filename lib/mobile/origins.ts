/**
 * Orígenes permitidos por CORS en la API móvil (sin dependencias, probable sin servidor).
 * En producción solo los dominios propios (y los de MOBILE_CORS_ORIGINS). localhost, 127.0.0.1 y exp:// son de
 * desarrollo: dejarlos abiertos en producción permite que una página local o un túnel lea respuestas de la API.
 */
const PRODUCTION_ORIGINS = new Set([
  'https://www.unicreditos.com',
  'https://unicreditos.com',
  'https://unicred-one.vercel.app',
])

const DEV_ORIGIN = /^(https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?|exp:\/\/.*)$/i

export function isAllowedMobileOrigin(
  origin: string | null,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!origin) return true // las apps nativas suelen omitir Origin (y no usan cookies)
  if (PRODUCTION_ORIGINS.has(origin)) return true
  if (/^unicreditos:\/\//i.test(origin)) return true
  const extra = (env.MOBILE_CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean)
  if (extra.includes(origin)) return true
  const isProduction = env.NODE_ENV === 'production'
  return !isProduction && DEV_ORIGIN.test(origin)
}
