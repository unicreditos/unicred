import { recordAudit } from '@/lib/audit'
import { readBankProof } from '@/lib/bank-proof'
import { evidenceResponseHeaders } from '@/lib/evidence-core'
import { authFailure } from '@/lib/admin-api'
import { requirePermission } from '@/lib/rbac'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** Sirve el comprobante bancario (verifica su hash) y deja registro de quién lo abrió. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  let adminId: string
  try {
    adminId = await requirePermission('kyc.review')
  } catch (err) {
    return authFailure(err)
  }
  const { id } = await params
  const found = await readBankProof(id)
  if (!found) return new Response('No encontrado', { status: 404 })
  await recordAudit({ actorUserId: adminId, action: 'BANK_PROOF_VIEWED', entityType: 'bank_proof', entityId: id, targetUserId: found.meta.userId, summary: 'Comprobante bancario abierto' })
  const ext = found.meta.mime === 'application/pdf' ? 'pdf' : found.meta.mime.split('/')[1]
  return new Response(new Uint8Array(found.bytes), {
    headers: evidenceResponseHeaders({ mime: found.meta.mime, sha256: found.meta.sha256, filename: `comprobante-${id.slice(-8)}.${ext}`, size: found.bytes.byteLength }),
  })
}
