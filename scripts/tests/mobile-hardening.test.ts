/**
 * API móvil endurecida: errores sin detalles internos, administración apagada por defecto y tokens
 * ligados a la contraseña vigente. Solo funciones puras: no tocan la base de datos.
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  GENERIC_ERROR_MESSAGE,
  isSafeClientMessage,
  mobileErrorPayload,
  mobileErrorStatus,
} from '../../lib/mobile/errors'
import { mobileAdminApiEnabled } from '../../lib/mobile/policy'
import { passwordFingerprint, signMobileToken, verifyMobileToken } from '../../lib/mobile/jwt'

describe('errores de la API móvil', () => {
  it('deja pasar mensajes de negocio', () => {
    for (const m of ['Préstamo no encontrado', 'Score inválido', 'Solo se desembolsan créditos aprobados']) {
      assert.equal(isSafeClientMessage(m), true, m)
      assert.equal(mobileErrorPayload(new Error(m)).message, m)
    }
  })

  it('oculta errores de base de datos, red y proveedores', () => {
    const leaks = [
      'Failed query: select "id" from "loan" where "user_id" = $1 params: user_123',
      'duplicate key value violates unique constraint "profile_cuil_unique"',
      'connect ECONNREFUSED 10.0.0.5:5432',
      'relation "loan" does not exist',
      'Request to https://api.mercadopago.com/v1/payments failed',
      'x'.repeat(400),
    ]
    for (const m of leaks) {
      const out = mobileErrorPayload(new Error(m))
      assert.equal(out.message, GENERIC_ERROR_MESSAGE, m.slice(0, 40))
      assert.equal(out.status, 500)
    }
  })

  it('mapea 401, 403 y 400 como antes', () => {
    assert.equal(mobileErrorStatus('unauthorized'), 401)
    assert.equal(mobileErrorStatus('No autorizado: falta permiso "x"'), 403)
    assert.equal(mobileErrorStatus('Score inválido'), 400)
    assert.equal(mobileErrorPayload(new Error('unauthorized')).status, 401)
    assert.equal(mobileErrorPayload('algo raro').message, 'error')
  })
})

describe('administración por API móvil', () => {
  it('está apagada salvo MOBILE_ADMIN_API=on', () => {
    assert.equal(mobileAdminApiEnabled({}), false)
    assert.equal(mobileAdminApiEnabled({ MOBILE_ADMIN_API: 'off' }), false)
    assert.equal(mobileAdminApiEnabled({ MOBILE_ADMIN_API: 'yes' }), false)
    assert.equal(mobileAdminApiEnabled({ MOBILE_ADMIN_API: ' ON ' }), true)
  })
})

describe('token móvil ligado a la contraseña', () => {
  process.env.BETTER_AUTH_SECRET = 'prueba-secreto-de-al-menos-16-caracteres'

  it('la huella cambia con la contraseña y no expone el hash', () => {
    const a = passwordFingerprint('hash-viejo')
    const b = passwordFingerprint('hash-nuevo')
    assert.notEqual(a, b)
    assert.equal(a, passwordFingerprint('hash-viejo'))
    assert.ok(!'hash-viejo'.includes(a) && a.length === 24)
  })

  it('el token lleva la huella y se verifica', () => {
    const pv = passwordFingerprint('hash-viejo')
    const token = signMobileToken({ userId: 'u1', email: 'a@b.com', pv })
    const payload = verifyMobileToken(token)
    assert.equal(payload?.sub, 'u1')
    assert.equal(payload?.pv, pv)
    assert.notEqual(payload?.pv, passwordFingerprint('hash-nuevo'))
  })

  it('rechaza tokens alterados', () => {
    const token = signMobileToken({ userId: 'u1', email: 'a@b.com', pv: 'x' })
    const [h, , s] = token.split('.')
    const forged = `${h}.${Buffer.from(JSON.stringify({ sub: 'admin', exp: 9999999999, pv: 'x' })).toString('base64url')}.${s}`
    assert.equal(verifyMobileToken(forged), null)
  })
})
