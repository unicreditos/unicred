import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { canTransitionDisbursement } from '../../lib/disbursement-state'

describe('transiciones de desembolso', () => {
  it('permite acreditar solo desde una orden abierta', () => {
    for (const status of ['pending', 'queued', 'processing']) {
      assert.equal(canTransitionDisbursement(status, 'credited'), true)
    }
    for (const status of ['failed', 'credited', 'completed', 'cancelled']) {
      assert.equal(canTransitionDisbursement(status, 'credited'), false)
    }
  })

  it('no permite marcar fallido un desembolso terminal ni reintentar uno acreditado', () => {
    for (const status of ['credited', 'completed']) {
      assert.equal(canTransitionDisbursement(status, 'failed'), false)
      assert.equal(canTransitionDisbursement(status, 'pending'), false)
    }
    assert.equal(canTransitionDisbursement('cancelled', 'pending'), false)
    assert.equal(canTransitionDisbursement('failed', 'pending'), true)
    assert.equal(canTransitionDisbursement('failed', 'credited'), false)
  })

  it('permite cancelar órdenes no acreditadas; reabrir requiere paso explícito a fallido', () => {
    for (const status of ['pending', 'queued', 'processing', 'failed']) {
      assert.equal(canTransitionDisbursement(status, 'cancelled'), true)
    }
    assert.equal(canTransitionDisbursement('credited', 'cancelled'), false)
    assert.equal(canTransitionDisbursement('completed', 'cancelled'), false)
    assert.equal(canTransitionDisbursement('cancelled', 'pending'), false)
    assert.equal(canTransitionDisbursement('cancelled', 'failed'), true)
  })
})
