import test from 'node:test'
import assert from 'node:assert/strict'
import { contingencyFromEnv, mergeContingency } from '../../lib/ops-flags-core'

test('el entorno puede forzar la contingencia', () => {
  assert.deepEqual(contingencyFromEnv({ VERIFICATION_CONTINGENCY: 'identity' }), { identity: true, bank: false })
  assert.deepEqual(contingencyFromEnv({ VERIFICATION_CONTINGENCY: ' Bank ; identity ' }), { identity: true, bank: true })
  assert.deepEqual(contingencyFromEnv({ VERIFICATION_CONTINGENCY: 'all' }), { identity: true, bank: true })
  assert.deepEqual(contingencyFromEnv({}), { identity: false, bank: false })
})

test('un operador la enciende por base y el entorno no se puede apagar desde el panel', () => {
  const none = { identity: false, bank: false }
  assert.equal(mergeContingency(none, [{ key: 'contingency.bank', value: 'on' }]).bank, true)
  assert.equal(mergeContingency(none, [{ key: 'contingency.bank', value: 'off' }]).bank, false)
  const forced = mergeContingency({ identity: true, bank: false }, [{ key: 'contingency.identity', value: 'off' }])
  assert.equal(forced.identity, true)
  assert.equal(forced.forcedByEnv.identity, true)
})

test('ignora claves ajenas', () => {
  assert.deepEqual(mergeContingency({ identity: false, bank: false }, [{ key: 'otra', value: 'on' }]), { identity: false, bank: false, forcedByEnv: { identity: false, bank: false } })
})
