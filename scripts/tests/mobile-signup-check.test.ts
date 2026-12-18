import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { SIGNUP_LIMITS, checkMobileSignup } from '../../lib/mobile/signup-check'

describe('registro móvil: validación', () => {
  it('acepta un alta normal y normaliza el email', () => {
    const r = checkMobileSignup('  Ana@Correo.COM ', 'Clave-segura-2026', ' Ana ')
    assert.deepEqual(r, { ok: true, email: 'ana@correo.com', name: 'Ana' })
  })

  it('rechaza emails inválidos o demasiado largos', () => {
    for (const e of ['', 'sin-arroba', 'a@b', 'a b@c.com', `${'x'.repeat(250)}@c.com`]) {
      assert.equal(checkMobileSignup(e, 'Clave-segura-2026', 'Ana').ok, false, e)
    }
  })

  it('rechaza contraseñas cortas, larguísimas, comunes o iguales al email', () => {
    assert.equal(checkMobileSignup('a@b.com', '1234567', '').ok, false)
    assert.equal(checkMobileSignup('a@b.com', 'x'.repeat(SIGNUP_LIMITS.passwordMax + 1), '').ok, false)
    assert.equal(checkMobileSignup('a@b.com', 'Password123', '').ok, false)
    assert.equal(checkMobileSignup('a@b.com', 'aaaaaaaaaa', '').ok, false)
    assert.equal(checkMobileSignup('mariana@correo.com', 'mariana@correo.com', '').ok, false)
  })

  it('mantiene el mensaje histórico de largo mínimo', () => {
    const r = checkMobileSignup('a@b.com', 'corta', '')
    assert.equal(r.ok, false)
    assert.match(r.ok ? '' : r.message, /al menos 8 caracteres/)
  })
})
