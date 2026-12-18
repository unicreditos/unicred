/**
 * Validación del registro móvil (sin dependencias). Antes solo se pedía 8 caracteres: sin formato de email,
 * sin tope de largo (una contraseña de megabytes obliga al servidor a hashearla) y sin lista de claves obvias.
 */
export const SIGNUP_LIMITS = { emailMax: 254, nameMax: 120, passwordMin: 8, passwordMax: 128 } as const

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const COMMON = new Set([
  '12345678', '123456789', '1234567890', '11111111', '00000000', 'password', 'password1', 'password123',
  'qwertyui', 'qwerty123', 'abc12345', 'iloveyou', 'admin123', 'contraseña', 'contrasena', 'contrasena1',
  'unicreditos', 'unicreditos1', 'argentina', 'argentina1', 'boca1234', 'river1234',
])

export type SignupCheck = { ok: true; email: string; name: string } | { ok: false; message: string }

export function checkMobileSignup(emailRaw: string, password: string, nameRaw: string): SignupCheck {
  const email = String(emailRaw ?? '').toLowerCase().trim()
  const name = String(nameRaw ?? '').trim()
  if (!email || email.length > SIGNUP_LIMITS.emailMax || !EMAIL.test(email)) {
    return { ok: false, message: 'Ingresá un email válido.' }
  }
  if (name.length > SIGNUP_LIMITS.nameMax) return { ok: false, message: 'El nombre es demasiado largo.' }
  const pwd = String(password ?? '')
  if (pwd.length < SIGNUP_LIMITS.passwordMin) {
    return { ok: false, message: `La contraseña debe tener al menos ${SIGNUP_LIMITS.passwordMin} caracteres` }
  }
  if (pwd.length > SIGNUP_LIMITS.passwordMax) {
    return { ok: false, message: `La contraseña no puede superar los ${SIGNUP_LIMITS.passwordMax} caracteres.` }
  }
  if (COMMON.has(pwd.toLowerCase()) || /^(.)\1+$/.test(pwd)) {
    return { ok: false, message: 'Esa contraseña es muy común. Elegí una más difícil de adivinar.' }
  }
  if (pwd.toLowerCase() === email || pwd.toLowerCase() === email.split('@')[0]) {
    return { ok: false, message: 'La contraseña no puede ser igual a tu email.' }
  }
  return { ok: true, email, name }
}
