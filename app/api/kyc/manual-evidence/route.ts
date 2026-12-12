import { NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { kycVerification } from '@/lib/db/schema'
import { storeEvidenceVersion } from '@/lib/evidence'
import { isEvidenceKind } from '@/lib/evidence-core'
import { getSession } from '@/lib/session'
import { consumeRateLimit } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const LIMITS: Record<string, number> = { dni_front: 8 * 1024 * 1024, dni_back: 8 * 1024 * 1024, selfie: 8 * 1024 * 1024, video: 30 * 1024 * 1024 }
const TYPES: Record<string, string[]> = {
  dni_front: ['image/jpeg', 'image/png', 'image/webp'],
  dni_back: ['image/jpeg', 'image/png', 'image/webp'],
  selfie: ['image/jpeg', 'image/png', 'image/webp'],
  video: ['video/mp4', 'video/webm'],
}

function validSignature(kind: string, mime: string, bytes: Buffer) {
  if (mime === 'image/jpeg') return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  if (mime === 'image/png') return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  if (mime === 'image/webp') return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
  if (mime === 'video/webm') return bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
  if (mime === 'video/mp4') return bytes.toString('ascii', 4, 8) === 'ftyp'
  return false
}

export async function POST(request: Request) {
  const session = await getSession()
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ ok: false, error: 'Ingresá para adjuntar documentos.' }, { status: 401 })
  const limit = await consumeRateLimit(`manual-kyc-upload:${userId}`, 12, 60 * 60 * 1000)
  if (!limit.ok) return NextResponse.json({ ok: false, error: 'Alcanzaste el límite de cargas. Intentá más tarde.' }, { status: 429 })
  const declaredLength = Number(request.headers.get('content-length') || 0)
  if (declaredLength > 32 * 1024 * 1024) return NextResponse.json({ ok: false, error: 'La solicitud supera el tamaño permitido.' }, { status: 413 })
  try {
    const form = await request.formData()
    const kind = String(form.get('kind') ?? '')
    const file = form.get('file')
    if (!isEvidenceKind(kind) || !(file instanceof File)) return NextResponse.json({ ok: false, error: 'Tipo de archivo inválido.' }, { status: 400 })
    if (file.size < 1 || file.size > LIMITS[kind]) return NextResponse.json({ ok: false, error: 'El archivo supera el tamaño permitido.' }, { status: 413 })
    if (!TYPES[kind].includes(file.type)) return NextResponse.json({ ok: false, error: 'Formato no permitido para este documento.' }, { status: 415 })
    const [kyc] = await db.select({ id: kycVerification.id, provider: kycVerification.provider, status: kycVerification.status }).from(kycVerification).where(eq(kycVerification.userId, userId)).limit(1)
    if (!kyc || kyc.provider !== 'manual_review' || !['pending', 'in_review', 'reviewing'].includes(kyc.status)) {
      return NextResponse.json({ ok: false, error: 'La carga documental solo está disponible para una revisión manual pendiente.' }, { status: 409 })
    }
    const bytes = Buffer.from(await file.arrayBuffer())
    if (!validSignature(kind, file.type, bytes)) return NextResponse.json({ ok: false, error: 'El contenido no coincide con el formato declarado.' }, { status: 415 })
    const saved = await storeEvidenceVersion({ userId, kind, bytes, mime: file.type, source: 'manual_upload', kycVerificationId: kyc.id })
    return NextResponse.json({ ok: true, version: saved.version, created: saved.created })
  } catch {
    return NextResponse.json({ ok: false, error: 'No se pudo guardar el documento. Reintentá.' }, { status: 500 })
  }
}
