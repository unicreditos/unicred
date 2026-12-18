import test from 'node:test'
import assert from 'node:assert/strict'
import { validateCbuOffline } from '../../lib/cbu'

test('un CBU real de ejemplo pasa y se descompone', () => {
  const r = validateCbuOffline('0170099220000067797370')
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.equal(r.bankCode, '017')
    assert.equal(r.branch, '0099')
    assert.equal(r.scheme, 'CBU')
  }
})

test('acepta espacios y guiones', () => {
  assert.equal(validateCbuOffline('01700992 20000067797370').ok, true)
  assert.equal(validateCbuOffline('0170-0992-2000-0067-7973-70').ok, true)
})

test('un dígito cambiado en cada bloque se detecta', () => {
  const bad1 = validateCbuOffline('0170199220000067797370')
  assert.deepEqual(bad1, { ok: false, reason: 'block1' })
  const bad2 = validateCbuOffline('0170099220000067797371')
  assert.deepEqual(bad2, { ok: false, reason: 'block2' })
})

test('largo o caracteres inválidos', () => {
  for (const v of ['', null, undefined, '123', '017009922000006779737', '01700992200000677973701', 'abcdefghijklmnopqrstuv']) {
    assert.deepEqual(validateCbuOffline(v as string), { ok: false, reason: 'format' })
  }
})
