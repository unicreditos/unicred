import test from 'node:test'
import assert from 'node:assert/strict'
import { mapLookupResponse } from '../../lib/argenapi'

test('402 (sin saldo) y 429 (límite) son contingencia del servicio, no dato inválido', () => {
  for (const httpStatus of [402, 429]) {
    const r = mapLookupResponse({ httpStatus })
    assert.equal(r.ok, false)
    assert.equal(r.status, 'quota_exceeded')
  }
})

test('401/403 sigue siendo clave inválida y 404 no encontrado', () => {
  assert.equal(mapLookupResponse({ httpStatus: 401 }).status, 'missing_key')
  assert.equal(mapLookupResponse({ httpStatus: 404 }).status, 'not_found')
})
