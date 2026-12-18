import { NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { bankAccount } from '@/lib/db/schema'
import { BANK_PROOF_MAX_BYTES, storeBankProof } from '@/lib/bank-proof'
import { normalizeDeclaredMime, sniffMime } from '@/lib/file-sniff'
import { consumeRateLimit } from '@/lib/rate-limit'
import { authFailure, rejectCrossOrigin } from '@/lib/admin-api'
import { requirePermission } from '@/lib/rbac'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Sube el comprobante bancario que respalda una validación manual. Solo personal con permiso de revisión de identidad. */
export async function POST(request: Request) {
  const cross = rejectCrossOrigin(request)
  if (cross) return cross
  let adminId: string
  try {
    adminId = await requirePermission('kyc.review')
  } catch (err) {
    return authFailure(err)
  }
  const limit = await consumeRateLimit(`bank-proof:${adminId}`, 30, 60 * 60 * 1000)
  if (!limit.ok) return NextResponse.json({ ok: false, error: 'Demasiadas cargas. Intentá más tarde.' }, { status: 429 })
  if (Number(request.headers.get('content-length') || 0) > BANK_PROOF_MAX_BYTES + 512 * 1024) {
    return NextResponse.json({ ok: false, error: 'El archivo supera el tamaño permitido (6 MB).' }, { status: 413 })
  }
  try {
    const form = await request.formData()
    const bankAccountId = String(form.get('bankAccountId') ?? '')
    const file = form.get('file')
    if (!bankAccountId || !(file instanceof File)) return NextResponse.json({ ok: false, error: 'Faltan datos.' }, { status: 400 })
    if (file.size < 1 || file.size > BANK_PROOF_MAX_BYTES) return NextResponse.json({ ok: false, error: 'El archivo supera el tamaño permitido (6 MB).' }, { status: 413 })
    const [acc] = await db.select({ id: bankAccount.id, userId: bankAccount.userId }).from(bankAccount).where(eq(bankAccount.id, bankAccountId)).limit(1)
    if (!acc) return NextResponse.json({ ok: false, error: 'Cuenta no encontrada.' }, { status: 404 })
    const bytes = Buffer.from(await file.arrayBuffer())
    const real = sniffMime(bytes)
    if (!real) return NextResponse.json({ ok: false, error: 'Formato no permitido: subí una imagen (JPG, PNG, WebP) o un PDF.' }, { status: 415 })
    const declared = normalizeDeclaredMime(file.type)
    if (declared && declared !== 'application/octet-stream' && declared !== real) {
      return NextResponse.json({ ok: false, error: 'El contenido no coincide con el formato declarado.' }, { status: 415 })
    }
    const saved = await storeBankProof({ userId: acc.userId, bankAccountId: acc.id, bytes, mime: real, uploadedBy: adminId })
    return NextResponse.json({ ok: true, id: saved.id, sha256: saved.sha256 })
  } catch {
    return NextResponse.json({ ok: false, error: 'No se pudo guardar el comprobante. Reintentá.' }, { status: 500 })
  }
}
