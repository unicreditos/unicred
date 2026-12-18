import { arCompactDate } from '@/lib/date-ar'
import { and, desc, eq, inArray, or } from 'drizzle-orm'
import { recordAudit } from '@/lib/audit'
import { db } from '@/lib/db'
import {
  bankAccount,
  disbursement,
  installment,
  kycVerification,
  loan,
  loanContract,
  loanProduct,
  merchant,
  payment,
  paymentReceipt,
  profile,
  supportCase,
} from '@/lib/db/schema'
import { assertCanApproveLoan } from '@/lib/loan-approval-gate'
import { assertAdminTransition, canSettleOnCollection } from '@/lib/loan-state'
import {
  activateLoanAfterDisbursement,
  ensurePendingDisbursement,
} from '@/lib/loan-schedule'
import {
  mobileAdminApproveLoan,
  mobileAdminRejectLoan,
} from '@/lib/mobile/ops'
import {
  notifyDisbursementCredited,
  notifyInfoRequest,
  notifyLoanCancelled,
  notifyLoanConditions,
  notifyLoanReopened,
  notifyPaymentReceived,
  notifyPaymentRejected,
} from '@/lib/notify-email'
import { getSession, newId } from '@/lib/session'
import { hasFreshSecondFactor } from '@/lib/admin-otp'
import { requireSecondFactorForEvidence } from '@/lib/admin-otp-core'
import { assertKey6 } from '@/lib/key6-store'
import { assertIdentityConsistent } from '@/lib/dni-cuil-store'
import { listEvidence, readEvidenceVerified } from '@/lib/evidence'
import { ocrMergeSql } from '@/lib/kyc-ocr-merge'
import { CBU_REASON_TEXT, validateCbuOffline } from '@/lib/cbu'
import { CONTINGENCY_LABEL, isContingencyFlag, setContingency } from '@/lib/ops-flags'
import { notifyKycManual } from '@/lib/notify-email'
import { getBankProofMeta } from '@/lib/bank-proof'
import { allInstallmentsAlreadyPaid } from '@/lib/payments/transfer-guard'
import { key6Record, evaluateKey6 } from '@/lib/key6'
import { assertLoanInputs, computeFrenchAmortization } from '@/lib/finance'
import { ensureLoanContract, notifyContractReady, requireAcceptedContract } from '@/lib/legal/expediente'
import { loadKycFacts, loadReopenFacts } from '@/lib/loan-admin-facts'
import {
  CONFLICT_MESSAGE,
  isStale,
  originacionKycBlockers,
  originacionKycMessage,
  reopenDecision,
  validateLoanEdit,
} from '@/lib/loan-admin-rules'
import { diffFields } from '@/lib/audit'
import {
  DISBURSEMENT_CREDITABLE_STATES,
  DISBURSEMENT_FAILABLE_STATES,
  DISBURSEMENT_RETRYABLE_STATES,
  DISBURSEMENT_REOPENABLE_STATES,
  canTransitionDisbursement,
} from '@/lib/disbursement-state'
import { kycLight } from '@/lib/kyc-columns'

export type DeskMutateAction =
  | 'approveApplication'
  | 'rejectApplication'
  | 'requestInformation'
  | 'cancelApplication'
  | 'decideKyc'
  | 'verifyBankManual'
  | 'moveKycToManual'
  | 'setContingency'
  | 'markDisbursed'
  | 'failDisbursement'
  | 'retryDisbursement'
  | 'registerPayment'
  | 'matchTransfer'
  | 'rejectTransfer'
  | 'logCollectionContact'
  | 'resolveTicket'
  | 'pauseMerchant'
  | 'activateMerchant'
  | 'createApplication'
  | 'reopenApplication'
  | 'editApplication'

export type DeskMutateResult = { ok: true; id?: string } | { ok: false; error: string; code?: 'conflict' | 'needs_confirmation' }

function fail(error: string): DeskMutateResult {
  return { ok: false, error }
}

function ok(id?: string): DeskMutateResult {
  return id ? { ok: true, id } : { ok: true }
}

/** Aplica un pago a una cuota sin depender de sesión cookie (JWT desk). */
async function deskApplyToInstallment(
  paymentId: string,
  installmentId: string,
  amountPaid: number,
  adminUserId: string,
) {
  const [inst] = await db.select().from(installment).where(eq(installment.id, installmentId)).limit(1)
  if (!inst) throw new Error('Cuota no encontrada')
  if (inst.status === 'paid') throw new Error('La cuota ya está pagada')
  const instAmount = Number(inst.amount)
  if (!Number.isFinite(instAmount) || instAmount <= 0) {
    throw new Error('Monto de cuota inválido')
  }
  if (!Number.isFinite(amountPaid) || amountPaid <= 0) {
    throw new Error('Monto abonado inválido: debe ser mayor a cero')
  }
  if (amountPaid < instAmount - 0.01) {
    throw new Error(
      `Monto insuficiente: $${amountPaid.toFixed(2)} es menor a la cuota $${instAmount.toFixed(2)}`,
    )
  }
  const [loanObj] = await db.select().from(loan).where(eq(loan.id, inst.loanId)).limit(1)
  if (!loanObj) throw new Error('Préstamo no encontrado')
  const now = new Date()
  await db.transaction(async (tx) => {
    await tx
      .update(payment)
      .set({ status: 'paid', paidAt: now, processedBy: adminUserId, updatedAt: now })
      .where(eq(payment.id, paymentId))
    await tx
      .update(installment)
      .set({ status: 'paid', paidAt: now })
      .where(eq(installment.id, installmentId))
    const instsAfter = await tx.select().from(installment).where(eq(installment.loanId, inst.loanId))
    const allPaid = instsAfter.every((i) => i.status === 'paid')
    if (allPaid && canSettleOnCollection(loanObj.status)) {
      await tx.update(loan).set({ status: 'paid', updatedAt: now }).where(eq(loan.id, inst.loanId))
    }
    await tx.insert(paymentReceipt).values({
      id: crypto.randomUUID(),
      receiptNumber: `C-${Date.now().toString().slice(-10)}`,
      receiptType: 'payment',
      userId: inst.userId,
      paymentId,
      loanId: inst.loanId,
      installmentId,
      amount: amountPaid.toFixed(2),
      currency: 'ARS',
      paidAt: now,
      issuedAt: now,
      createdAt: now,
    })
  })
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]
async function lockedFresh(tx: Tx, id: string, expected: unknown): Promise<boolean> {
  const [r] = await tx.select({ updatedAt: loan.updatedAt }).from(loan).where(eq(loan.id, id)).for('update').limit(1)
  return Boolean(r) && !isStale(expected, r.updatedAt)
}

export async function deskMutate(
  adminUserId: string,
  action: DeskMutateAction,
  payload: Record<string, unknown>,
): Promise<DeskMutateResult> {
  try {
    switch (action) {
      case 'approveApplication': {
        const applicationId = String(payload.applicationId || '')
        const comment = String(payload.comment || payload.note || '').trim()
        if (!applicationId) return fail('Solicitud requerida')
        const [row] = await db.select().from(loan).where(eq(loan.id, applicationId)).limit(1)
        if (!row) return fail('Solicitud no encontrada')
        await assertCanApproveLoan(row)
        await mobileAdminApproveLoan(adminUserId, applicationId, comment)
        await db.transaction(async (tx) => {
          await ensurePendingDisbursement(tx, {
            loanId: applicationId,
            userId: row.userId,
            amount: Number(row.principal),
            now: new Date(),
          })
        })
        await recordAudit({
          actorUserId: adminUserId,
          action: 'LOAN_APPROVED',
          entityType: 'loan',
          entityId: applicationId,
          targetUserId: row.userId,
          summary: comment,
        })
        return ok()
      }

      case 'rejectApplication': {
        const applicationId = String(payload.applicationId || '')
        const comment = String(payload.comment || payload.note || payload.reason || '').trim()
        if (!applicationId) return fail('Solicitud requerida')
        await mobileAdminRejectLoan(adminUserId, applicationId, comment)
        return ok()
      }

      case 'requestInformation': {
        const applicationId = String(payload.applicationId || '')
        const message = String(payload.message || payload.comment || '').trim()
        if (!applicationId) return fail('Solicitud requerida')
        if (message.length < 8) return fail('Escribí qué información falta (mínimo 8 caracteres)')
        const [row] = await db.select().from(loan).where(eq(loan.id, applicationId)).limit(1)
        if (!row) return fail('Solicitud no encontrada')
        if (row.status !== 'pending') return fail('Solo se puede pedir información con la solicitud pendiente')
        await recordAudit({
          actorUserId: adminUserId,
          action: 'LOAN_INFO_REQUESTED',
          entityType: 'loan',
          entityId: applicationId,
          targetUserId: row.userId,
          summary: message,
        })
        await notifyInfoRequest({ userId: row.userId, loanId: applicationId, message })
        return ok()
      }

      case 'cancelApplication': {
        const id = String(payload.id || payload.applicationId || '')
        const reason = String(payload.reason || 'Anulado')
        if (!id) return fail('Solicitud requerida')
        const [row] = await db.select().from(loan).where(eq(loan.id, id)).limit(1)
        if (!row) return fail('Solicitud no encontrada')
        if (row.status === 'active' || row.status === 'paid') {
          return fail('El crédito ya está vigente o saldado')
        }
        assertAdminTransition(row.status, 'cancelled')
        const now = new Date()
        await db.update(loan).set({ status: 'cancelled', rejectionReason: reason, updatedAt: now }).where(eq(loan.id, id))
        await db
          .update(disbursement)
          .set({ status: 'failed', failureReason: reason, updatedAt: now })
          .where(and(eq(disbursement.loanId, id), inArray(disbursement.status, DISBURSEMENT_FAILABLE_STATES)))
        await recordAudit({
          actorUserId: adminUserId,
          action: 'LOAN_CANCELLED',
          entityType: 'loan',
          entityId: id,
          targetUserId: row.userId,
          summary: reason,
        })
        await notifyLoanCancelled({ userId: row.userId, loanId: id, reason })
        return ok()
      }

      case 'decideKyc': {
        const kycId = String(payload.kycId || '')
        const status = payload.status === 'verified' ? 'approved' : 'rejected'
        const notes = String(payload.notes || '').trim().slice(0, 1000)
        if (!kycId) return fail('KYC requerido')
        const [acc] = await db.select(kycLight).from(kycVerification).where(eq(kycVerification.id, kycId)).limit(1)
        if (!acc) return fail('KYC no encontrado')
        const manual = acc.provider === 'manual_review'
        if (status === 'approved') await assertIdentityConsistent(acc.userId, 'admin_decideKyc', adminUserId)
        const checks = payload.manualChecks && typeof payload.manualChecks === 'object' ? payload.manualChecks as Record<string, unknown> : {}
        if (status === 'approved' && manual) {
          const sessionId = (await getSession())?.session?.id ?? null
          if (requireSecondFactorForEvidence() && !(await hasFreshSecondFactor(adminUserId, sessionId))) {
            return fail('Verificá el segundo factor antes de aprobar documentos de identidad.')
          }
          const requiredChecks = ['front', 'back', 'face', 'liveness']
          if (requiredChecks.some((key) => checks[key] !== true) || notes.trim().length < 8) {
            return fail('Para aprobar, confirmá cada control y agregá una nota de revisión de al menos 8 caracteres.')
          }
          const evidence = await listEvidence(acc.userId)
          for (const kind of ['dni_front', 'dni_back', 'selfie', 'video'] as const) {
            const latest = evidence.find((item) => item.kind === kind && !item.supersededBy)
            if (!latest || !await readEvidenceVerified(acc.userId, kind, latest.version).then((r) => r.ok)) {
              return fail(`Falta evidencia íntegra y vigente: ${kind}.`)
            }
          }
        } else if (status === 'approved') {
          await assertKey6(acc.userId, 'admin_decideKyc', adminUserId)
        }
        const now = new Date()
        const manualDecision = manual && status === 'approved'
          ? { manualDecision: { approved: true, reviewerId: adminUserId, reviewedAt: now.toISOString(), checks: { front: true, back: true, face: true, liveness: true }, note: notes.trim() } }
          : null
        await db
          .update(kycVerification)
          .set({
            ...(status === 'approved' && !manual
              ? { ocrData: ocrMergeSql({ key6: key6Record(evaluateKey6({ hasFront: true, hasBack: true, hasSelfie: true, livenessPassed: true, sessionApproved: true }), 'admin_decideKyc', now) }) }
              : {}),
            ...(manualDecision ? { ocrData: ocrMergeSql(manualDecision), cuilVerified: true } : {}),
            status,
            rejectionReason: status === 'rejected' ? notes || 'Rechazado' : null,
            reviewedBy: adminUserId,
            reviewedAt: now,
            updatedAt: now,
            verificationLevel: status === 'approved' ? (manual ? 'manual_review' : 'biometric') : acc.verificationLevel,
          })
          .where(eq(kycVerification.id, kycId))
        await db.update(profile).set({ kycStatus: status, updatedAt: now }).where(eq(profile.userId, acc.userId))
        await recordAudit({
          actorUserId: adminUserId,
          action: status === 'approved' ? 'KYC_APPROVED' : 'KYC_REJECTED',
          entityType: 'kyc_verification',
          entityId: kycId,
          targetUserId: acc.userId,
          summary: notes || status,
          changes: manual
            ? { method: 'manual_document_review', reviewerChecks: status === 'approved' ? { front: true, back: true, face: true, liveness: true } : null }
            : { method: 'didit' },
        })
        return ok()
      }

      case 'moveKycToManual': {
        // Contingencia: Didit sin saldo o caído. El operador pasa una identidad en curso a revisión documental:
        // el cliente sube DNI, selfie y video desde su panel y un operador decide con controles y segundo factor.
        const kycId = String(payload.kycId || '')
        const note = String(payload.note || '').trim().slice(0, 500)
        if (!kycId) return fail('KYC requerido')
        if (note.length < 8) return fail('Indicá el motivo (mínimo 8 caracteres), por ejemplo: sin saldo en Didit.')
        const [acc] = await db.select(kycLight).from(kycVerification).where(eq(kycVerification.id, kycId)).limit(1)
        if (!acc) return fail('KYC no encontrado')
        if (acc.provider === 'manual_review') return fail('Esta identidad ya está en revisión manual.')
        if (acc.status === 'approved') return fail('La identidad ya está aprobada.')
        const now = new Date()
        await db
          .update(kycVerification)
          .set({
            provider: 'manual_review',
            status: 'pending',
            verificationLevel: 'none',
            ocrData: ocrMergeSql({ manualFallback: { reason: 'operator_contingency', previousProvider: acc.provider, operatorId: adminUserId, note, submittedAt: now.toISOString(), state: 'awaiting_documents' } }),
            updatedAt: now,
          })
          .where(eq(kycVerification.id, kycId))
        await db.update(profile).set({ kycStatus: 'pending', updatedAt: now }).where(eq(profile.userId, acc.userId))
        await notifyKycManual({ userId: acc.userId })
        await recordAudit({
          actorUserId: adminUserId,
          action: 'KYC_MOVED_TO_MANUAL',
          entityType: 'kyc_verification',
          entityId: kycId,
          targetUserId: acc.userId,
          summary: note,
          changes: { from: acc.provider, to: 'manual_review' },
        })
        return ok()
      }

      case 'setContingency': {
        // Interruptor global: con Didit o ArgenAPI sin saldo/caídos, se deja de consultarlos y todo pasa a validación manual.
        const flag = payload.flag
        const note = String(payload.note || '').trim().slice(0, 300)
        if (!isContingencyFlag(flag)) return fail('Servicio inválido')
        if (payload.on !== 'on' && payload.on !== 'off') return fail('Estado inválido')
        if (note.length < 8) return fail('Indicá el motivo (mínimo 8 caracteres).')
        const on = payload.on === 'on'
        await setContingency(flag, on, adminUserId)
        await recordAudit({
          actorUserId: adminUserId,
          action: on ? 'CONTINGENCY_ON' : 'CONTINGENCY_OFF',
          entityType: 'ops_flag',
          entityId: flag,
          summary: `${CONTINGENCY_LABEL[flag]}: ${on ? 'contingencia activada' : 'contingencia desactivada'} · ${note}`,
          severity: 'warning',
        })
        return ok()
      }

      case 'verifyBankManual': {
        // Contingencia: ArgenAPI sin saldo o caída. Se valida la cuenta a mano contra un comprobante bancario.
        const bankAccountId = String(payload.bankAccountId || '')
        const note = String(payload.note || '').trim().slice(0, 500)
        if (!bankAccountId) return fail('Cuenta requerida')
        if (payload.confirm !== 'ok') return fail('Confirmá que controlaste el comprobante bancario.')
        if (note.length < 8) return fail('Anotá la referencia del comprobante y qué controlaste (mínimo 8 caracteres).')
        const [acc] = await db.select().from(bankAccount).where(eq(bankAccount.id, bankAccountId)).limit(1)
        if (!acc) return fail('Cuenta no encontrada')
        const proofId = String(payload.proofId || '')
        const proof = proofId ? await getBankProofMeta(proofId) : null
        if (!proof || proof.bankAccountId !== acc.id || proof.userId !== acc.userId) return fail('Adjuntá el comprobante bancario de esta cuenta.')
        const number = acc.cbu || acc.cvu
        if (!number) return fail('La cuenta no tiene CBU ni CVU cargado: no se puede validar a mano solo con el alias.')
        const offline = validateCbuOffline(number)
        if (!offline.ok) return fail(`El CBU/CVU no pasa el control de dígitos. ${CBU_REASON_TEXT[offline.reason]}`)
        const [prof] = await db.select({ cuil: profile.cuil }).from(profile).where(eq(profile.userId, acc.userId)).limit(1)
        const digits = (v: string | null | undefined) => String(v ?? '').replace(/\D/g, '')
        if (!digits(acc.holderCuil) || !digits(prof?.cuil)) return fail('Falta el CUIL del titular o del cliente: completalo antes de validar.')
        if (digits(acc.holderCuil) !== digits(prof?.cuil)) return fail('El CUIL del titular no coincide con el del cliente. No se validan a mano cuentas de terceros.')
        const sessionId = (await getSession())?.session?.id ?? null
        if (requireSecondFactorForEvidence() && !(await hasFreshSecondFactor(adminUserId, sessionId))) {
          return fail('Verificá el segundo factor antes de validar una cuenta a mano.')
        }
        const now = new Date()
        const prev = acc.verificationData && typeof acc.verificationData === 'object' ? (acc.verificationData as Record<string, any>) : {}
        const manual = { at: now.toISOString(), by: adminUserId, note, checks: { cbuDigits: true, holderCuilMatchesClient: true, bankReceiptSeen: true }, proof: { id: proof.id, sha256: proof.sha256, mime: proof.mime }, offline }
        await db
          .update(bankAccount)
          .set({
            isVerified: true,
            verificationMethod: 'manual_review',
            verifiedAt: now,
            verifiedBy: adminUserId,
            updatedAt: now,
            verificationData: {
              ...prev,
              manual,
              attempts: [...(Array.isArray(prev.attempts) ? prev.attempts : []).slice(-9), { at: now.toISOString(), method: 'manual_review', ok: true, by: adminUserId, message: note, proofId: proof.id }],
            } as any,
          })
          .where(eq(bankAccount.id, bankAccountId))
        await recordAudit({
          actorUserId: adminUserId,
          action: 'BANK_ACCOUNT_MANUAL_VERIFIED',
          entityType: 'bank_account',
          entityId: bankAccountId,
          targetUserId: acc.userId,
          summary: note,
          changes: { method: 'manual_review', checks: manual.checks },
        })
        return ok()
      }

      case 'markDisbursed': {
        const disbursementId = String(payload.disbursementId || '')
        const reference = String(payload.reference || '')
        if (!disbursementId) return fail('Desembolso requerido')
        const [d] = await db.select().from(disbursement).where(eq(disbursement.id, disbursementId)).limit(1)
        if (!d) return fail('Desembolso no encontrado')
        if (!canTransitionDisbursement(d.status, 'credited')) {
          return fail('El estado actual del desembolso no permite acreditarlo. Reencolá los fallidos desde Tesorería.')
        }
        const [loanRow] = await db.select().from(loan).where(eq(loan.id, d.loanId)).limit(1)
        if (!loanRow) return fail('Crédito no encontrado')
        if (loanRow.status !== 'approved' && loanRow.status !== 'active') {
          return fail('El crédito debe estar calificado')
        }
        try {
          await requireAcceptedContract(loanRow.id)
        } catch (err) {
          return fail(err instanceof Error ? err.message : 'Contrato no aceptado')
        }
        let destinationId = d.bankAccountId
        if (!destinationId) {
          const [dest] = await db
            .select({ id: bankAccount.id, cbu: bankAccount.cbu, cvu: bankAccount.cvu })
            .from(bankAccount)
            .where(and(eq(bankAccount.userId, d.userId), eq(bankAccount.isActive, true)))
            .orderBy(desc(bankAccount.isPrimary))
            .limit(1)
          destinationId = dest?.id ?? null
          if (destinationId) {
            await db
              .update(disbursement)
              .set({ bankAccountId: destinationId, updatedAt: new Date() })
              .where(eq(disbursement.id, disbursementId))
          }
        }
        if (!destinationId) {
          return fail(
            'El titular no tiene CBU/CVU de desembolso. Pedile que lo cargue en el panel antes de acreditar.',
          )
        }
        const [bank] = await db.select().from(bankAccount).where(eq(bankAccount.id, destinationId)).limit(1)
        const digits = String(bank?.cbu || bank?.cvu || '').replace(/\D/g, '')
        if (!/^\d{22}$/.test(digits)) {
          return fail('CBU/CVU de desembolso inválido o incompleto.')
        }
        const now = new Date()
        const receiptNumber = `DES-${arCompactDate(now)}-${d.id.slice(-8).toUpperCase()}`
        await db.transaction(async (tx) => {
          const acquired = await tx
            .update(disbursement)
            .set({
              status: 'credited',
              creditedAt: now,
              receiptNumber,
              referenceNumber: reference || d.referenceNumber,
              processedBy: adminUserId,
              updatedAt: now,
            })
            .where(and(eq(disbursement.id, disbursementId), inArray(disbursement.status, DISBURSEMENT_CREDITABLE_STATES)))
            .returning({ id: disbursement.id })
          if (!acquired.length) throw new Error('El estado del desembolso cambió; actualizá Tesorería e intentá de nuevo.')
          await activateLoanAfterDisbursement(tx, {
            loanId: loanRow.id,
            userId: d.userId,
            principal: Number(loanRow.principal),
            term: loanRow.term,
            monthlyRate: Number(loanRow.monthlyRate),
            now,
          })
        })
        await recordAudit({
          actorUserId: adminUserId,
          action: 'DISBURSEMENT_CREDITED',
          entityType: 'disbursement',
          entityId: d.id,
          targetUserId: d.userId,
          summary: `Acreditado ${reference || receiptNumber}`,
        })
        await notifyDisbursementCredited({ userId: d.userId, amount: d.amount })
        return ok()
      }

      case 'failDisbursement': {
        const disbursementId = String(payload.disbursementId || '')
        const reason = String(payload.reason || 'Fallido')
        if (!disbursementId) return fail('Desembolso requerido')
        const [failed] = await db
          .update(disbursement)
          .set({ status: 'failed', failureReason: reason, processedBy: adminUserId, updatedAt: new Date() })
          .where(and(eq(disbursement.id, disbursementId), inArray(disbursement.status, DISBURSEMENT_FAILABLE_STATES)))
          .returning({ id: disbursement.id })
        if (!failed) return fail('Solo se pueden marcar fallidos desembolsos pendientes o en proceso.')
        await recordAudit({
          actorUserId: adminUserId,
          action: 'DISBURSEMENT_FAILED',
          entityType: 'disbursement',
          entityId: disbursementId,
          summary: reason,
        })
        return ok()
      }

      case 'retryDisbursement': {
        const disbursementId = String(payload.disbursementId || '')
        if (!disbursementId) return fail('Desembolso requerido')
        const result = await db.transaction(async (tx) => {
          const [target] = await tx
            .select({ loanId: disbursement.loanId })
            .from(disbursement)
            .where(eq(disbursement.id, disbursementId))
            .limit(1)
          if (!target) return { ok: false as const, error: 'Desembolso no encontrado.' }

          const [loanRow] = await tx
            .select({ status: loan.status })
            .from(loan)
            .where(eq(loan.id, target.loanId))
            .for('update')
            .limit(1)
          if (!loanRow || loanRow.status !== 'approved') {
            return { ok: false as const, error: 'Solo se reencolan desembolsos de créditos aprobados.' }
          }

          const [contract] = await tx
            .select({ status: loanContract.status })
            .from(loanContract)
            .where(eq(loanContract.loanId, target.loanId))
            .limit(1)
          if (contract?.status !== 'accepted') {
            return { ok: false as const, error: 'El cliente debe aceptar el contrato antes de reencolar el desembolso.' }
          }

          const [requeued] = await tx
            .update(disbursement)
            .set({ status: 'pending', failureReason: null, referenceNumber: null, updatedAt: new Date() })
            .where(and(
              eq(disbursement.id, disbursementId),
              eq(disbursement.loanId, target.loanId),
              inArray(disbursement.status, DISBURSEMENT_RETRYABLE_STATES),
            ))
            .returning({ id: disbursement.id })
          if (!requeued) return { ok: false as const, error: 'Solo se reencolan desembolsos fallidos.' }
          return { ok: true as const }
        })
        if (!result.ok) return fail(result.error)
        await recordAudit({
          actorUserId: adminUserId,
          action: 'DISBURSEMENT_RETRY',
          entityType: 'disbursement',
          entityId: disbursementId,
          summary: 'Reencolado',
        })
        return ok()
      }

      case 'registerPayment': {
        const creditId = String(payload.creditId || '')
        const amount = Number(payload.amount)
        const channel = String(payload.channel || 'mercadopago')
        const notes = String(payload.notes || '')
        if (!creditId || !(amount > 0)) return fail('Crédito e importe requeridos')
        const [loanRow] = await db.select().from(loan).where(eq(loan.id, creditId)).limit(1)
        if (!loanRow || loanRow.status !== 'active') return fail('Crédito no vigente')
        const pendingInsts = await db
          .select()
          .from(installment)
          .where(eq(installment.loanId, creditId))
          .orderBy(installment.number)
        const next = pendingInsts.find((i) => i.status === 'pending' || i.status === 'overdue')
        if (!next) return fail('No hay cuotas pendientes')
        const isTransfer = channel === 'transferencia'
        const instAmount = Number(next.amount)
        if (!isTransfer && amount < instAmount - 0.01) {
          return fail(
            `Monto insuficiente: $${amount.toFixed(2)} es menor a la cuota $${instAmount.toFixed(2)}`,
          )
        }

        const paymentId = newId('pay')
        const method = isTransfer ? 'transferencia_rm' : 'mercado_pago'
        await db.insert(payment).values({
          id: paymentId,
          userId: loanRow.userId,
          loanId: creditId,
          installmentId: next.id,
          amount: amount.toFixed(2),
          currency: 'ARS',
          status: isTransfer ? 'pending_review' : 'pending',
          method,
          source: 'admin',
          notes: notes || (isTransfer ? 'Transferencia a conciliar' : 'Cobro mesa'),
          processedBy: adminUserId,
          createdAt: new Date(),
          updatedAt: new Date(),
          gatewayResponse: { installment_ids: [next.id] },
        })
        if (!isTransfer) {
          await deskApplyToInstallment(paymentId, next.id, amount, adminUserId)
          await notifyPaymentReceived({
            userId: loanRow.userId,
            amount,
            installmentNumber: next.number,
          })
        }
        await recordAudit({
          actorUserId: adminUserId,
          action: 'COLLECTION_REGISTERED',
          entityType: 'payment',
          entityId: paymentId,
          targetUserId: loanRow.userId,
          summary: `Cobro ${channel} ${amount}`,
        })
        return ok(paymentId)
      }

      case 'matchTransfer': {
        const paymentId = String(payload.paymentId || '')
        if (!paymentId) return fail('Pago requerido')
        const [row] = await db.select().from(payment).where(eq(payment.id, paymentId)).limit(1)
        if (!row) return fail('Pago no encontrado')
        if (row.status !== 'pending_review' && row.status !== 'pending') {
          return fail('El pago no está pendiente de conciliación')
        }
        const meta = (row.gatewayResponse ?? {}) as { installment_ids?: string[] }
        let ids = meta.installment_ids?.length
          ? meta.installment_ids
          : row.installmentId
            ? [row.installmentId]
            : []
        if (!ids.length) {
          if (!row.loanId) return fail('Pago sin cuota asociada')
          const insts = await db.select().from(installment).where(eq(installment.loanId, row.loanId))
          const next = insts.find((i) => i.status === 'pending' || i.status === 'overdue')
          if (!next) return fail('Sin cuotas pendientes')
          ids = [next.id]
        }
        const currentStatuses = await db.select({ status: installment.status }).from(installment).where(inArray(installment.id, ids))
        if (allInstallmentsAlreadyPaid(currentStatuses.map((r) => r.status))) {
          return fail('Las cuotas de esta transferencia ya están pagadas por otro pago. Rechazala como duplicada para no registrar la cobranza dos veces.')
        }
        for (const iid of ids) {
          const [inst] = await db.select().from(installment).where(eq(installment.id, iid)).limit(1)
          if (inst && inst.status !== 'paid') {
            const payAmt = Number(row.amount)
            const due = Number(inst.amount)
            if (payAmt < due - 0.01) {
              return fail(
                `Monto insuficiente: $${payAmt.toFixed(2)} es menor a la cuota $${due.toFixed(2)}`,
              )
            }
            await deskApplyToInstallment(row.id, inst.id, Math.max(payAmt, due), adminUserId)
          }
        }
        await recordAudit({
          actorUserId: adminUserId,
          action: 'TRANSFER_APPROVED',
          entityType: 'payment',
          entityId: paymentId,
          targetUserId: row.userId,
          summary: 'Transferencia conciliada',
        })
        const [paidInst] = ids.length
          ? await db.select({ number: installment.number }).from(installment).where(eq(installment.id, ids[0])).limit(1)
          : []
        await notifyPaymentReceived({
          userId: row.userId,
          amount: row.amount,
          installmentNumber: paidInst?.number,
        })
        return ok()
      }

      case 'rejectTransfer': {
        const paymentId = String(payload.paymentId || '')
        const reason = String(payload.reason || 'Rechazado')
        if (!paymentId) return fail('Pago requerido')
        const [rejectedPay] = await db.select().from(payment).where(eq(payment.id, paymentId)).limit(1)
        if (!rejectedPay) return fail('Pago no encontrado')
        await db
          .update(payment)
          .set({
            status: 'failed',
            failureReason: reason,
            processedBy: adminUserId,
            updatedAt: new Date(),
          })
          .where(eq(payment.id, paymentId))
        await notifyPaymentRejected({ userId: rejectedPay.userId, amount: rejectedPay.amount, reason })
        await recordAudit({
          actorUserId: adminUserId,
          action: 'TRANSFER_REJECTED',
          entityType: 'payment',
          entityId: paymentId,
          summary: reason,
        })
        return ok()
      }

      case 'logCollectionContact': {
        const caseId = String(payload.caseId || '')
        const note = String(payload.note || '')
        const channel = String(payload.channel || 'otro')
        const nextAction = String(payload.nextAction || note)
        if (!caseId || !note) return fail('Caso y nota requeridos')
        const creditId = caseId.startsWith('col-') ? caseId.slice(4) : caseId
        await recordAudit({
          actorUserId: adminUserId,
          action: 'COLLECTION_CONTACT',
          entityType: 'loan',
          entityId: creditId,
          summary: `${channel}: ${note}`,
          changes: { channel, note, nextAction },
        })
        return ok()
      }

      case 'resolveTicket': {
        const id = String(payload.id || '')
        if (!id) return fail('Ticket requerido')
        await db
          .update(supportCase)
          .set({
            status: 'resolved',
            assignedAdminId: adminUserId,
            response: 'Resuelto desde mesa admin',
            respondedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(supportCase.id, id))
        await recordAudit({
          actorUserId: adminUserId,
          action: 'SUPPORT_RESOLVED',
          entityType: 'support_case',
          entityId: id,
          summary: 'Ticket resuelto',
        })
        return ok()
      }

      case 'pauseMerchant': {
        const id = String(payload.id || '')
        if (!id) return fail('Comercio requerido')
        await db.update(merchant).set({ status: 'paused', updatedAt: new Date() }).where(eq(merchant.id, id))
        await recordAudit({
          actorUserId: adminUserId,
          action: 'MERCHANT_PAUSED',
          entityType: 'merchant',
          entityId: id,
          summary: 'Comercio pausado',
        })
        return ok()
      }

      case 'activateMerchant': {
        const id = String(payload.id || '')
        if (!id) return fail('Comercio requerido')
        await db.update(merchant).set({ status: 'active', updatedAt: new Date() }).where(eq(merchant.id, id))
        await recordAudit({
          actorUserId: adminUserId,
          action: 'MERCHANT_ACTIVATED',
          entityType: 'merchant',
          entityId: id,
          summary: 'Comercio activado',
        })
        return ok()
      }

      case 'createApplication': {
        const clientId = String(payload.clientId || '')
        // Key 6 para clientes (personal exento): sin identidad completa no se da de alta una solicitud.
        if (clientId) await assertKey6(clientId, 'admin_createApplication', adminUserId, { grandfatherLegacy: true })
        const productId = String(payload.productId || '')
        const amount = Number(payload.amount)
        const installmentsCount = Number(payload.installments)
        const purpose = String(payload.purpose || 'Crédito personal')
        const merchantId = payload.merchantId ? String(payload.merchantId) : null
        if (!clientId || !productId || !(amount > 0) || !(installmentsCount > 0)) {
          return fail('Datos incompletos')
        }
        // KYC obligatorio en originación (Didit vigente + consentimiento BCRA + ARCA sin revisión pendiente).
        const kycBlockers = originacionKycBlockers(await loadKycFacts(clientId))
        if (kycBlockers.length) return fail(originacionKycMessage(kycBlockers))
        const [prod] = await db.select().from(loanProduct).where(eq(loanProduct.id, productId)).limit(1)
        if (!prod || !prod.active) return fail('Producto inválido')
        if (amount < Number(prod.minAmount) || amount > Number(prod.maxAmount)) {
          return fail('Monto fuera de rango')
        }
        if (installmentsCount < prod.minTerm || installmentsCount > prod.maxTerm) {
          return fail('Plazo fuera de rango')
        }
        const monthlyRate = Number(prod.monthlyRate)
        assertLoanInputs(amount, installmentsCount, monthlyRate)
        const amort = computeFrenchAmortization(amount, installmentsCount, monthlyRate)
        const id = newId('loan')
        const now = new Date()
        await db.insert(loan).values({
          id,
          userId: clientId,
          productId,
          merchantId,
          type: prod.type || 'personal',
          principal: amount.toFixed(2),
          term: installmentsCount,
          monthlyRate: String(monthlyRate),
          tna: String(prod.tna),
          tea: String(amort.tea),
          cft: String(amort.cft),
          installmentAmount: amort.installmentAmount.toFixed(2),
          totalAmount: amort.totalAmount.toFixed(2),
          status: 'pending',
          purpose,
          createdAt: now,
          updatedAt: now,
        })
        await recordAudit({
          actorUserId: adminUserId,
          action: 'LOAN_CREATED_ADMIN',
          entityType: 'loan',
          entityId: id,
          targetUserId: clientId,
          summary: `Alta mesa ${amount} · ${installmentsCount} cuotas`,
        })
        return ok(id)
      }

      case 'reopenApplication': {
        const id = String(payload.applicationId || payload.id || '')
        const reason = String(payload.reason || payload.comment || '').trim()
        if (!id) return fail('Solicitud requerida')
        const [row] = await db.select().from(loan).where(eq(loan.id, id)).limit(1)
        if (!row) return fail('Solicitud no encontrada')
        if (isStale(payload.expectedUpdatedAt, row.updatedAt)) return { ok: false, error: CONFLICT_MESSAGE, code: 'conflict' }
        const facts = await loadReopenFacts(id, row.status)
        const verdict = reopenDecision(facts, { reason, confirmSigned: payload.confirmSigned === true || payload.confirmSigned === 'true' })
        if (!verdict.ok) return { ok: false, error: verdict.error, code: verdict.code === 'needs_confirmation' ? 'needs_confirmation' : undefined }
        assertAdminTransition(row.status, 'pending')
        const now = new Date()
        // Bloqueo optimista: se relee la fila con lock y se compara la versión que vio el operador.
        const done = await db.transaction(async (tx) => {
          if (!(await lockedFresh(tx, id, payload.expectedUpdatedAt))) return false
          await tx.update(loan).set({ status: 'pending', rejectionReason: null, updatedAt: now }).where(eq(loan.id, id))
          // Un desembolso pendiente de un crédito aprobado deja de valer; los acreditados no se tocan (ya bloqueado arriba).
          await tx
            .update(disbursement)
            .set({ status: 'failed', failureReason: `Reabierto: ${reason}`, updatedAt: now })
            .where(and(eq(disbursement.loanId, id), inArray(disbursement.status, DISBURSEMENT_REOPENABLE_STATES)))
          return true
        })
        if (!done) return { ok: false, error: CONFLICT_MESSAGE, code: 'conflict' }
        await recordAudit({
          actorUserId: adminUserId,
          action: 'LOAN_REOPENED',
          entityType: 'loan',
          entityId: id,
          targetUserId: row.userId,
          severity: 'warning',
          summary: `Vuelta a pendiente desde ${row.status}: ${reason}`,
          changes: { estado: { antes: row.status, despues: 'pending' }, motivo: reason, firmaConfirmada: facts.contractAccepted },
        })
        await notifyLoanReopened({ userId: row.userId, loanId: id })
        return ok(id)
      }

      case 'editApplication': {
        const id = String(payload.applicationId || payload.id || '')
        const reason = String(payload.reason || payload.comment || '').trim()
        if (!id) return fail('Solicitud requerida')
        const [row] = await db.select().from(loan).where(eq(loan.id, id)).limit(1)
        if (!row) return fail('Solicitud no encontrada')
        if (isStale(payload.expectedUpdatedAt, row.updatedAt)) return { ok: false, error: CONFLICT_MESSAGE, code: 'conflict' }
        const amount = payload.amount === undefined || payload.amount === '' ? null : Number(payload.amount)
        const installments = payload.installments === undefined || payload.installments === '' ? null : Number(payload.installments)
        const [prod] = row.productId ? await db.select().from(loanProduct).where(eq(loanProduct.id, row.productId)).limit(1) : []
        if (!prod) return fail('El crédito no tiene un producto asociado: no se puede validar el rango.')
        const [contractRow] = await db
          .select({ id: loanContract.id, status: loanContract.status })
          .from(loanContract)
          .where(eq(loanContract.loanId, id))
          .limit(1)
        const verdict = validateLoanEdit(
          {
            status: row.status,
            principal: Number(row.principal),
            term: row.term,
            contractAccepted: contractRow?.status === 'accepted',
          },
          { amount, installments },
          { minAmount: Number(prod.minAmount), maxAmount: Number(prod.maxAmount), minTerm: prod.minTerm, maxTerm: prod.maxTerm },
          reason,
        )
        if (!verdict.ok) return fail(verdict.error)
        const nextAmount = amount ?? Number(row.principal)
        const nextTerm = installments ?? row.term
        assertLoanInputs(nextAmount, nextTerm, Number(row.monthlyRate))
        const amort = computeFrenchAmortization(nextAmount, nextTerm, Number(row.monthlyRate))
        const patch = {
          principal: nextAmount.toFixed(2),
          term: nextTerm,
          tea: String(amort.tea),
          cft: String(amort.cft),
          installmentAmount: amort.installmentAmount.toFixed(2),
          totalAmount: amort.totalAmount.toFixed(2),
        }
        const now = new Date()
        const done = await db.transaction(async (tx) => {
          if (!(await lockedFresh(tx, id, payload.expectedUpdatedAt))) return 'stale' as const
          const [freshContract] = await tx
            .select({ status: loanContract.status })
            .from(loanContract)
            .where(eq(loanContract.loanId, id))
            .limit(1)
          if (freshContract?.status === 'accepted') return 'signed' as const
          const updated = await tx
            .update(loan)
            .set({ ...patch, updatedAt: now })
            .where(and(eq(loan.id, id), or(eq(loan.status, 'pending'), eq(loan.status, 'approved'))))
            .returning({ id: loan.id })
          if (!updated.length) return 'stale' as const
          if (row.status === 'approved') {
            await ensureLoanContract(
              tx,
              { id, userId: row.userId, type: row.type, status: 'approved' },
              { generatedBy: adminUserId, now },
            )
          }
          return 'ok' as const
        })
        if (done === 'signed') {
          return fail('El cliente ya firmó el contrato. Para cambiar las condiciones hay que reabrir la solicitud.')
        }
        if (done !== 'ok') return { ok: false, error: CONFLICT_MESSAGE, code: 'conflict' }
        await recordAudit({
          actorUserId: adminUserId,
          action: 'LOAN_EDITED_ADMIN',
          entityType: 'loan',
          entityId: id,
          targetUserId: row.userId,
          severity: 'warning',
          summary: `Edición de condiciones: ${reason}`,
          changes: { motivo: reason, diff: diffFields(row as unknown as Record<string, unknown>, patch) },
        })
        if (row.status === 'approved') {
          const [ready] = await db
            .select({ id: loanContract.id, status: loanContract.status })
            .from(loanContract)
            .where(eq(loanContract.loanId, id))
            .limit(1)
          if (ready && ready.status !== 'accepted') {
            await notifyContractReady({
              userId: row.userId,
              contractId: ready.id,
              principal: nextAmount,
              term: nextTerm,
            })
          }
        } else {
          await notifyLoanConditions({
            userId: row.userId,
            loanId: id,
            principal: nextAmount,
            term: nextTerm,
            note: reason,
          })
        }
        return ok(id)
      }

      default:
        return fail(`Acción no soportada: ${action}`)
    }
  } catch (err) {
    return fail(err instanceof Error ? err.message : 'Error en mutación')
  }
}
