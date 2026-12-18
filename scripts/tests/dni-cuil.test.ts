import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { checkDniCuil, cuilCheckDigit, dniFromValidCuil, dniInCuil, isValidPersonCuil, sameDni } from '../../lib/dni-cuil'

const make = (prefix: string, dni: string) => {
  const body = `${prefix}${dni.padStart(8, '0')}`
  return `${body}${cuilCheckDigit(body)}`
}

describe('DNI dentro del CUIL (2 digitos antes, 1 despues)', () => {
  const cuil = make('20', '30123456')
  const otro = make('27', '41987654')

  it('los 8 digitos centrales son el DNI, no los ultimos digitos', () => {
    assert.equal(dniInCuil(cuil), '30123456')
    assert.equal(dniInCuil(`${cuil.slice(0, 2)}-${cuil.slice(2, 10)}-${cuil.slice(10)}`), '30123456')
    assert.ok(!cuil.endsWith('456'), 'el CUIL no termina con el DNI: lleva el digito verificador al final')
  })
  it('DNI de 7 digitos: el CUIL lo completa con un cero a la izquierda', () => {
    const c = make('20', '7654321')
    assert.equal(dniInCuil(c), '07654321')
    assert.ok(sameDni('7654321', dniInCuil(c)))
    assert.equal(dniFromValidCuil(c), '7654321')
  })
  it('valida largo, prefijo y digito verificador', () => {
    assert.ok(isValidPersonCuil(cuil))
    assert.ok(!isValidPersonCuil(`${cuil.slice(0, 10)}${(Number(cuil[10]) + 1) % 10}`))
    assert.ok(!isValidPersonCuil('30123456789'))
    assert.ok(!isValidPersonCuil('2030123'))
    assert.equal(dniFromValidCuil(`${cuil.slice(0, 10)}${(Number(cuil[10]) + 1) % 10}`), null)
  })
  it('perfil coherente: DNI y CUIL de la misma persona', () => {
    const r = checkDniCuil({ dni: '30.123.456', cuil, documentDni: '30123456' })
    assert.deepEqual(r.problems, [])
    assert.ok(r.ok && r.comparable)
  })
  it('el documento leido es de otra persona: se detecta contra el CUIL y contra el DNI', () => {
    const r = checkDniCuil({ dni: '30123456', cuil, documentDni: '41987654' })
    assert.ok(!r.ok)
    assert.deepEqual(r.problems.sort(), ['documento_distinto_del_cuil', 'documento_distinto_del_dni'])
    assert.match(r.message ?? '', /documento verificado/)
  })
  it('DNI del perfil distinto del que lleva el CUIL', () => {
    assert.deepEqual(checkDniCuil({ dni: '41987654', cuil }).problems, ['cuil_no_contiene_dni'])
  })
  it('comparar contra los ultimos digitos del CUIL daria un falso aviso: aca no', () => {
    // El DNI 987654 aparece al final del CUIL de otra persona, pero no esta en los 8 digitos centrales.
    assert.ok(!checkDniCuil({ dni: '41987654', cuil: otro }).problems.length)
  })
  it('CUIL invalido se marca; sin datos suficientes no se compara; CUIT de empresa queda fuera', () => {
    assert.ok(checkDniCuil({ cuil: `${cuil.slice(0, 10)}${(Number(cuil[10]) + 1) % 10}` }).problems.includes('cuil_invalido'))
    assert.deepEqual(checkDniCuil({ dni: '', cuil: '' }), { ok: true, comparable: false, problems: [], message: null })
    assert.deepEqual(checkDniCuil({ dni: '30123456', cuil: '30712345678', documentDni: '1' }).problems, [])
  })
})
