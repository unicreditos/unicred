import test from 'node:test'
import assert from 'node:assert/strict'
import { buildLegajo } from '../../lib/verification-legajo'

const base = { accounts: [], bcra: [] }

test('identidad manual aprobada muestra operador, controles y nota', () => {
  const l = buildLegajo({
    ...base,
    names: { op1: 'Ana Operadora' },
    kyc: { id: 'k1', provider: 'manual_review', status: 'approved', verificationLevel: 'manual_review', reviewedBy: 'op1', reviewedAt: '2026-12-01T10:00:00Z', createdAt: '2026-11-30T10:00:00Z', faceMatchScore: null, rejectionReason: null, ocrData: { manualDecision: { approved: true, note: 'Documentos legibles' } } },
  })
  assert.equal(l.length, 1)
  assert.equal(l[0].origin, 'Manual')
  assert.equal(l[0].status, 'ok')
  assert.equal(l[0].by, 'Ana Operadora')
  assert.match(l[0].detail, /Documentos legibles/)
})

test('Didit automático sin revisor y consulta ARCA registrada', () => {
  const l = buildLegajo({ ...base, kyc: { id: 'k2', provider: 'didit', status: 'approved', verificationLevel: 'biometric', reviewedBy: null, reviewedAt: null, createdAt: '2026-11-01T00:00:00Z', faceMatchScore: 93.4, rejectionReason: null, ocrData: { arcaPadron: {}, arcaLookedUpAt: '2026-11-01T00:00:05Z' } } })
  assert.equal(l.find((e) => e.area === 'Identidad')?.origin, 'Automática')
  assert.match(l.find((e) => e.area === 'Identidad')!.detail, /93 %/)
  assert.ok(l.some((e) => e.area === 'Padrón fiscal'))
})

test('cuenta: intentos de ArgenAPI fallidos y validación manual, más reciente primero', () => {
  const acc = { id: 'a1', bankName: 'Banco X', cbu: '0170099220000067797370', cvu: null, alias: null, isVerified: true, verificationMethod: 'manual_review', verifiedAt: '2026-12-02T00:00:00Z', verifiedBy: 'op1', verificationData: { attempts: [
    { at: '2026-12-01T00:00:00Z', method: 'unicred_lookup', ok: false, status: 'quota_exceeded', message: 'Sin saldo' },
    { at: '2026-12-02T00:00:00Z', method: 'manual_review', ok: true, by: 'op1', message: 'Validada con comprobante', proofId: 'bp_1' },
  ] } }
  const l = buildLegajo({ ...base, accounts: [acc], names: { op1: 'Ana' } })
  assert.equal(l.length, 2)
  assert.equal(l[0].origin, 'Manual')
  assert.equal(l[0].by, 'Ana')
  assert.equal(l[0].proofId, 'bp_1')
  assert.equal(l[1].proofId, null)
  assert.equal(l[1].status, 'rejected')
  assert.match(l[1].detail, /····7370/)
  assert.ok(!l[1].detail.includes('0170099220000067797370'))
})

test('BCRA según la peor situación', () => {
  const l = buildLegajo({ ...base, bcra: [
    { id: 'b1', worstSituation: 1, source: 'bcra', consultedAt: '2026-12-01T00:00:00Z', createdAt: null },
    { id: 'b2', worstSituation: 3, source: 'bcra', consultedAt: '2026-12-02T00:00:00Z', createdAt: null },
  ] })
  assert.equal(l[0].status, 'rejected')
  assert.equal(l[1].status, 'ok')
})
