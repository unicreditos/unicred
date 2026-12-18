import test from 'node:test'
import assert from 'node:assert/strict'
import { allInstallmentsAlreadyPaid, installmentIdsOf, transferOverlap } from '../../lib/payments/transfer-guard'

const row = (status: string, ids: string[], first: string | null = ids[0] ?? null) => ({ status, installmentId: first, gatewayResponse: { installment_ids: ids } })

test('lee las cuotas del metadato o de la columna', () => {
  assert.deepEqual(installmentIdsOf(row('paid', ['a', 'b'])), ['a', 'b'])
  assert.deepEqual(installmentIdsOf({ status: 'paid', installmentId: 'x', gatewayResponse: null }), ['x'])
  assert.deepEqual(installmentIdsOf({ status: 'paid', installmentId: null, gatewayResponse: {} }), [])
})

test('detecta superposición con transferencias acreditadas o en revisión', () => {
  assert.equal(transferOverlap([row('paid', ['a'])], ['a', 'z']), 'paid')
  assert.equal(transferOverlap([row('pending_review', ['b', 'c'])], ['c']), 'pending')
  assert.equal(transferOverlap([row('paid', ['a']), row('pending_review', ['a'])], ['a']), 'paid')
})

test('rechazadas, vencidas o de otras cuotas no bloquean', () => {
  assert.equal(transferOverlap([row('failed', ['a']), row('expired', ['a']), row('cancelled', ['a'])], ['a']), null)
  assert.equal(transferOverlap([row('paid', ['q'])], ['a']), null)
  assert.equal(transferOverlap([], ['a']), null)
})

test('conciliar sobre cuotas ya pagadas se detecta', () => {
  assert.equal(allInstallmentsAlreadyPaid(['paid', 'paid']), true)
  assert.equal(allInstallmentsAlreadyPaid(['paid', 'pending']), false)
  assert.equal(allInstallmentsAlreadyPaid([]), false)
})
