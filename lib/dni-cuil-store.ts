/** Regla DNI <-> CUIL sobre la base. La regla vive en lib/dni-cuil.ts; aca solo se juntan los datos y se deja constancia. */
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { kycVerification, profile } from '@/lib/db/schema'
import { recordAudit } from '@/lib/audit'
import { checkDniCuil, type DniCuilProblem } from '@/lib/dni-cuil'
import { requiresKey6 } from '@/lib/key6'
import { roleOfUser } from '@/lib/key6-store'

export class IdentityMismatchError extends Error {
  code = 'IDENTITY_MISMATCH' as const
  problems: DniCuilProblem[]
  constructor(problems: DniCuilProblem[], message: string) {
    super(message)
    this.problems = problems
  }
}

export type IdentityMismatch = { problems: DniCuilProblem[]; message: string }

/**
 * Cruza DNI y CUIL del perfil con el DNI leido del documento. null = coherente (o sin datos para comparar, o personal interno).
 * documentDni: si no se pasa, se usa el ultimo leido guardado en la verificacion.
 */
export async function identityMismatchFor(userId: string, documentDni?: string | null): Promise<IdentityMismatch | null> {
  const role = await roleOfUser(userId)
  if (!requiresKey6(role)) return null
  const [prof] = await db.select({ dni: profile.dni, cuil: profile.cuil }).from(profile).where(eq(profile.userId, userId)).limit(1)
  if (!prof) return null
  let doc = documentDni ?? null
  if (!doc) {
    const [kyc] = await db.select({ dniNumber: kycVerification.dniNumber }).from(kycVerification).where(eq(kycVerification.userId, userId)).limit(1)
    doc = kyc?.dniNumber ?? null
  }
  const r = checkDniCuil({ dni: prof.dni, cuil: prof.cuil, documentDni: doc })
  return r.ok || !r.message ? null : { problems: r.problems, message: r.message }
}

/** Constancia del bloqueo: auditoria SIN datos personales (solo ids internos y los codigos del problema). */
export async function recordIdentityMismatch(input: {
  userId: string
  where: string
  mismatch: IdentityMismatch
  actorUserId?: string | null
}): Promise<void> {
  await recordAudit({
    actorUserId: input.actorUserId ?? '',
    action: 'IDENTITY_MISMATCH_BLOCKED',
    entityType: 'kyc_verification',
    entityId: input.userId,
    targetUserId: input.userId,
    severity: 'warning',
    summary: `Identidad no aprobada (${input.where}): ${input.mismatch.problems.join(', ')}`,
    changes: { problems: input.mismatch.problems, where: input.where },
  }).catch(() => undefined)
}

/** Lanza IdentityMismatchError si el documento o el DNI del perfil no coinciden con el DNI que lleva el CUIL. */
export async function assertIdentityConsistent(
  userId: string,
  where: string,
  actorUserId?: string | null,
  documentDni?: string | null,
): Promise<void> {
  const mismatch = await identityMismatchFor(userId, documentDni)
  if (!mismatch) return
  await recordIdentityMismatch({ userId, where, mismatch, actorUserId })
  throw new IdentityMismatchError(mismatch.problems, mismatch.message)
}
