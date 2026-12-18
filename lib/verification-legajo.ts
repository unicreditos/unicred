/**
 * Legajo de verificaciones del cliente: una línea de tiempo con cada comprobación que se hizo sobre la persona,
 * quién/qué la hizo (servicio automático u operador) y con qué resultado. Se arma a partir de los datos que ya se guardan
 * (identidad, cuentas bancarias, consultas BCRA), sin tablas nuevas. Función pura: no consulta la base.
 */
export type LegajoArea = 'Identidad' | 'Cuenta bancaria' | 'Riesgo crediticio' | 'Padrón fiscal'
export type LegajoEntry = {
  key: string
  at: string | null
  area: LegajoArea
  method: string
  origin: 'Automática' | 'Manual'
  status: 'ok' | 'pending' | 'rejected' | 'warn'
  detail: string
  by: string | null
  /** Comprobante bancario adjunto (solo validaciones manuales de cuenta). */
  proofId?: string | null
}

type Json = Record<string, any>
export type LegajoInput = {
  kyc?: {
    id: string
    provider: string | null
    status: string
    verificationLevel: string | null
    reviewedBy: string | null
    reviewedAt: Date | string | null
    createdAt: Date | string | null
    faceMatchScore: number | string | null
    rejectionReason: string | null
    ocrData: unknown
  } | null
  accounts: Array<{
    id: string
    bankName: string | null
    cbu: string | null
    cvu: string | null
    alias: string | null
    isVerified: boolean | null
    verificationMethod: string | null
    verifiedAt: Date | string | null
    verifiedBy: string | null
    verificationData: unknown
  }>
  bcra: Array<{ id: string; worstSituation: number | null; source: string | null; consultedAt: Date | string | null; createdAt: Date | string | null }>
  /** id de usuario → nombre para mostrar. */
  names?: Record<string, string>
}

const METHOD_LABEL: Record<string, string> = {
  didit: 'Didit (biometría + documento)',
  manual_review: 'Revisión documental manual',
  creditos_online: 'Alta por el equipo',
  internal_review: 'Revisión interna',
  unicred_lookup: 'ArgenAPI (red bancaria)',
  argenapi: 'ArgenAPI (red bancaria)',
  manual_declared: 'Declarada por el cliente (sin validar)',
  bcra: 'Central de Deudores del BCRA',
  bcra_api: 'Central de Deudores del BCRA',
}
export const methodLabel = (m: string | null | undefined) => (m ? METHOD_LABEL[m] ?? m : 'Sin método')

const iso = (v: Date | string | null | undefined) => (v ? new Date(v).toISOString() : null)
const maskAcc = (a: { cbu: string | null; cvu: string | null; alias: string | null; bankName: string | null }) => {
  const n = a.cbu || a.cvu || ''
  return `${a.bankName || 'Cuenta'}${n ? ` ····${n.slice(-4)}` : a.alias ? ` (${a.alias})` : ''}`
}

export function buildLegajo(input: LegajoInput): LegajoEntry[] {
  const name = (id: string | null) => (id ? input.names?.[id] ?? `operador …${id.slice(-6)}` : null)
  const out: LegajoEntry[] = []

  const k = input.kyc
  if (k) {
    const ocr = (k.ocrData && typeof k.ocrData === 'object' ? k.ocrData : {}) as Json
    const manual = k.provider === 'manual_review'
    const decision = ocr.manualDecision as Json | undefined
    const status = k.status === 'approved' ? 'ok' : k.status === 'rejected' ? 'rejected' : 'pending'
    const bits: string[] = []
    if (k.faceMatchScore != null && Number.isFinite(Number(k.faceMatchScore))) bits.push(`coincidencia facial ${Math.round(Number(k.faceMatchScore))} %`)
    if (manual && decision?.approved) bits.push('controles: frente, dorso, rostro y prueba de vida')
    if (decision?.note) bits.push(`nota: ${String(decision.note).slice(0, 160)}`)
    if (k.rejectionReason) bits.push(`motivo: ${k.rejectionReason}`)
    const mf = ocr.manualFallback as Json | undefined
    if (!manual && k.reviewedBy) bits.push('confirmada por un operador')
    if (mf?.reason === 'operator_contingency') bits.push('pasada a revisión manual por contingencia del servicio')
    out.push({
      key: `kyc:${k.id}`,
      at: iso(k.reviewedAt) ?? iso(k.createdAt),
      area: 'Identidad',
      method: methodLabel(k.provider),
      origin: manual ? 'Manual' : 'Automática',
      status,
      detail: bits.join(' · ') || (status === 'pending' ? 'En curso' : '—'),
      by: name(k.reviewedBy),
    })
    if (ocr.arcaPadron) {
      out.push({
        key: `arca:${k.id}`,
        at: typeof ocr.arcaLookedUpAt === 'string' ? ocr.arcaLookedUpAt : iso(k.createdAt),
        area: 'Padrón fiscal',
        method: 'Padrón ARCA',
        origin: 'Automática',
        status: 'ok',
        detail: 'Datos fiscales consultados al registrarse',
        by: null,
      })
    }
  }

  for (const a of input.accounts) {
    const vd = (a.verificationData && typeof a.verificationData === 'object' ? a.verificationData : {}) as Json
    const attempts: Json[] = Array.isArray(vd.attempts) ? vd.attempts : []
    attempts.forEach((t, i) => {
      const manual = t.method === 'manual_review'
      out.push({
        key: `acc:${a.id}:${i}`,
        at: typeof t.at === 'string' ? t.at : null,
        area: 'Cuenta bancaria',
        method: methodLabel(t.method),
        origin: manual ? 'Manual' : 'Automática',
        status: t.ok ? 'ok' : 'rejected',
        detail: `${maskAcc(a)}${t.message ? ` · ${String(t.message).slice(0, 160)}` : ''}${!t.ok && !manual && t.status ? ` (${t.status})` : ''}`,
        by: manual ? name(typeof t.by === 'string' ? t.by : a.verifiedBy) : null,
        proofId: manual && typeof t.proofId === 'string' ? t.proofId : null,
      })
    })
    if (attempts.length === 0 && a.verificationMethod) {
      out.push({
        key: `acc:${a.id}`,
        at: iso(a.verifiedAt),
        area: 'Cuenta bancaria',
        method: methodLabel(a.verificationMethod),
        origin: a.verificationMethod === 'manual_review' ? 'Manual' : 'Automática',
        status: a.isVerified ? 'ok' : a.verificationMethod === 'manual_declared' ? 'warn' : 'pending',
        detail: maskAcc(a),
        by: name(a.verifiedBy),
      })
    }
  }

  for (const b of input.bcra) {
    out.push({
      key: `bcra:${b.id}`,
      at: iso(b.consultedAt) ?? iso(b.createdAt),
      area: 'Riesgo crediticio',
      method: methodLabel(b.source ?? 'bcra'),
      origin: 'Automática',
      status: b.worstSituation == null || b.worstSituation <= 1 ? 'ok' : b.worstSituation === 2 ? 'warn' : 'rejected',
      detail: b.worstSituation ? `Peor situación: ${b.worstSituation}` : 'Sin deudas informadas',
      by: null,
    })
  }

  return out.sort((x, y) => (y.at ?? '').localeCompare(x.at ?? ''))
}
