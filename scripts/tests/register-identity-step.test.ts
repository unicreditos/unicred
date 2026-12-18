/**
 * Paso "Confirmá tu identidad" del alta: el botón no puede quedar bloqueado para una persona real
 * y las claves candidatas no se repiten.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { isSocietyLabelForDidit } from '../../lib/didit-expected'
import { uniqueCuilChoices } from '../../lib/identity-choices'

const wizard = readFileSync(new URL('../../components/register-wizard.tsx', import.meta.url), 'utf8')

describe('claves candidatas sin repetidos', () => {
  it('quita la misma clave aunque venga con otro formato', () => {
    const rows = [
      { cuil: '27046021172', name: 'ROMERO JUANA BAUTISTA' },
      { cuil: '27-04602117-2', name: 'ROMERO JUANA BAUTISTA' },
      { cuil: '27046021172', name: 'ROMERO JUANA BAUTISTA' },
      { cuil: '20046021177', name: 'OTRA' },
    ]
    assert.deepEqual(uniqueCuilChoices(rows).map((r) => r.cuil), ['27046021172', '20046021177'])
  })

  it('ignora filas sin clave', () => {
    assert.deepEqual(uniqueCuilChoices([{ cuil: '' }, { cuil: 'abc' }]), [])
  })
})

describe('nombre de persona vs razón social', () => {
  it('una persona con el nombre del padrón no es sociedad', () => {
    assert.equal(isSocietyLabelForDidit('ROMERO JUANA BAUTISTA', ''), false)
    assert.equal(isSocietyLabelForDidit('Juan Perez', ''), false)
  })

  it('una razón social sí se bloquea', () => {
    assert.equal(isSocietyLabelForDidit('CRONEC S.R.L.', ''), true)
  })

  it('el botón ya no compara el nombre contra el propio nombre del padrón', () => {
    assert.ok(!/isSocietyLabelForDidit\(name,\s*identity\.name\)/.test(wizard))
    assert.ok(/identityLooksLikeCompany/.test(wizard))
  })
})
