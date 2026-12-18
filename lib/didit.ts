import { createHmac, timingSafeEqual } from 'node:crypto'
import { ocrMergeSql } from '@/lib/kyc-ocr-merge'
import { preserveLegacyEvidence, saveVersionedEvidence } from '@/lib/evidence'
import { isKycFresh } from '@/lib/kyc-validity'
import { db } from '@/lib/db'
import { diditSession, diditWebhookLog, kycVerification, merchant, profile } from '@/lib/db/schema'
import { newId } from '@/lib/session'
import { eq } from 'drizzle-orm'
import { notifyKycDecision } from '@/lib/notify-email'
import { parseDiditCapture, kycMediaBundle } from '@/lib/didit-capture'
import { persistKycMedia } from '@/lib/didit-media'
import { key6EnforceExisting, key6Gate, key6InputFromDecision, key6Record } from '@/lib/key6'
import { loadKey6ForUser, recordKey6Block, roleOfUser } from '@/lib/key6-store'
import { identityMismatchFor, recordIdentityMismatch, type IdentityMismatch } from '@/lib/dni-cuil-store'

const DIDIT_API = 'https://verification.didit.me'
const WEBHOOK_MAX_SKEW_SECONDS = 300
const COOKIE_NAME = 'unicred_didit_session'
const COOKIE_MAX_AGE = 60 * 60 * 24 * 7

export const DIDIT_SESSION_COOKIE = COOKIE_NAME

export type DiditKycStatus = 'pending' | 'reviewing' | 'approved' | 'rejected'

export type DiditExpectedDetails = {
  first_name?: string
  last_name?: string
  date_of_birth?: string
  nationality?: string
  identification_number?: string
  gender?: string
  id_country?: string
}

export type DiditContactDetails = {
  email?: string
  phone?: string
}

export type DiditSessionResult = {
  sessionId: string
  url: string
  vendorData: string
  workflowId: string
}

type DiditWorkflow = {
  uuid?: string
  workflow_id?: string
  workflow_label?: string
  is_default?: boolean
  is_archived?: boolean
  status?: string
}

type CreateSessionResponse = {
  session_id?: string
  url?: string
  verification_url?: string
  session_token?: string
  detail?: string
}

export function isDiditConfigured() {
  return Boolean(process.env.DIDIT_API_KEY?.trim())
}

export async function diditApprovedForUser(userId: string) {
  if (!userId) return false
  const [kyc] = await db
    .select({
      status: kycVerification.status,
      provider: kycVerification.provider,
      expiresAt: kycVerification.expiresAt,
      reviewedAt: kycVerification.reviewedAt,
      updatedAt: kycVerification.updatedAt,
      ocrData: kycVerification.ocrData,
    })
    .from(kycVerification)
    .where(eq(kycVerification.userId, userId))
    .limit(1)
  if ((kyc?.provider !== 'didit' && kyc?.provider !== 'manual_review') || kyc.status !== 'approved') return false
  const manualDecision = (kyc.ocrData as Record<string, unknown> | null)?.manualDecision as Record<string, unknown> | undefined
  if (kyc.provider === 'manual_review' && (manualDecision?.approved !== true || !manualDecision.reviewerId)) return false
  // Vigencia: la verificación vence a los 12 meses (KYC_MAX_AGE_MONTHS) y exige reverificar.
  if (!isKycFresh({ expiresAt: kyc.expiresAt, reviewedAt: kyc.reviewedAt, updatedAt: kyc.updatedAt })) return false
  const [prof] = await db
    .select({ kycStatus: profile.kycStatus })
    .from(profile)
    .where(eq(profile.userId, userId))
    .limit(1)
  if (prof?.kycStatus !== 'approved') return false
  if (kyc.provider === 'manual_review') {
    const checks = manualDecision?.checks as Record<string, unknown> | undefined
    return checks?.front === true && checks.back === true && checks.face === true && checks.liveness === true
  }
  // Key 6: un cliente solo cuenta como verificado con DNI frente, dorso y selfie + prueba de vida + sesion aprobadas.
  // Personal exento. Aprobados anteriores a Key 6 (sin registro key6) se toleran salvo KEY6_ENFORCE_EXISTING=yes.
  const k6 = await loadKey6ForUser(userId)
  if (k6.gate.allow) return true
  return !k6.hasRecord && !key6EnforceExisting()
}

function humanizeDiditApiError(status: number, detail: string) {
  if (/enough credits|top up/i.test(detail)) {
    return 'Didit no tiene créditos disponibles. Recargá en business.didit.me; la verificación se abre dentro de UNICRÉDITOS.'
  }
  return `Didit ${status}: ${detail}`
}

export function diditSiteUrl() {
  return (
    process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.BETTER_AUTH_URL ||
    'http://localhost:3000'
  ).replace(/\/$/, '')
}

export function diditCallbackUrl() {
  return `${diditSiteUrl()}/verification/didit`
}

export function diditWebhookUrl() {
  return `${diditSiteUrl()}/api/webhooks/didit`
}

export function diditCookieOptions(sessionId: string) {
  return {
    name: COOKIE_NAME,
    value: sessionId,
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: COOKIE_MAX_AGE,
  }
}

function apiKey() {
  const key = process.env.DIDIT_API_KEY?.trim()
  if (!key) throw new Error('Falta DIDIT_API_KEY. Cargala en .env.local y en el host.')
  return key
}

async function diditFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${DIDIT_API}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      'x-api-key': apiKey(),
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
    cache: 'no-store',
  })
  const text = await res.text()
  let json: unknown = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = { detail: text }
  }
  if (!res.ok) {
    const detail =
      json && typeof json === 'object' && 'detail' in json
        ? String((json as { detail: unknown }).detail)
        : text.slice(0, 240)
    throw new Error(humanizeDiditApiError(res.status, detail || 'error de API'))
  }
  return json as T
}

let cachedWorkflowId: string | null = null

export async function resolveDiditWorkflowId() {
  const fromEnv = process.env.DIDIT_WORKFLOW_ID?.trim()
  if (fromEnv) return fromEnv
  if (cachedWorkflowId) return cachedWorkflowId

  const page = await diditFetch<{ results?: DiditWorkflow[] }>('/v3/workflows/?limit=50')
  const published = (page.results ?? []).filter((w) => !w.is_archived && w.status === 'published')
  const chosen = published.find((w) => w.is_default) ?? published[0] ?? page.results?.[0]
  const id = chosen?.workflow_id || chosen?.uuid
  if (!id) throw new Error('No hay un workflow publicado en Didit. Crealo en la consola y cargá DIDIT_WORKFLOW_ID.')
  cachedWorkflowId = id
  return id
}

export { splitPersonName } from './didit-expected'

export async function createDiditSession(input: {
  vendorData: string
  callback?: string
  language?: string
  expectedDetails?: DiditExpectedDetails
  contactDetails?: DiditContactDetails
  metadata?: Record<string, unknown>
}) {
  const workflowId = await resolveDiditWorkflowId()
  const body: Record<string, unknown> = {
    workflow_id: workflowId,
    callback: input.callback ?? diditCallbackUrl(),
    vendor_data: input.vendorData,
    language: input.language ?? 'es',
  }
  if (input.expectedDetails && Object.values(input.expectedDetails).some(Boolean)) {
    body.expected_details = input.expectedDetails
  }
  if (input.contactDetails && Object.values(input.contactDetails).some(Boolean)) {
    body.contact_details = input.contactDetails
  }
  if (input.metadata) body.metadata = input.metadata

  const session = await diditFetch<CreateSessionResponse>('/v3/session/', {
    method: 'POST',
    body: JSON.stringify(body),
  })
  const sessionId = session.session_id
  const url = session.url || session.verification_url
  if (!sessionId || !url) {
    throw new Error('Didit no devolvió session_id o url de verificación.')
  }
  return { sessionId, url, workflowId } satisfies Omit<DiditSessionResult, 'vendorData'>
}

export async function getDiditDecision(sessionId: string) {
  return diditFetch<Record<string, unknown>>(`/v3/session/${encodeURIComponent(sessionId)}/decision/`)
}

export const DIDIT_WEBHOOK_EVENTS = [
  'status.updated',
  'data.updated',
  'user.status.updated',
  'user.data.updated',
  'business.status.updated',
  'business.data.updated',
  'activity.created',
  'transaction.created',
  'transaction.status.updated',
] as const

export function mapDiditToKyc(status: string): DiditKycStatus | null {
  switch (status) {
    case 'Approved':
      return 'approved'
    case 'Declined':
      return 'rejected'
    case 'In Review':
    case 'Resubmitted':
    case 'In Progress':
    case 'Awaiting User':
      return 'reviewing'
    case 'Abandoned':
    case 'Not Started':
      return 'pending'
    case 'Expired':
    case 'KYC Expired':
    case 'Kyc Expired':
      return 'pending'
    default:
      return null
  }
}

function asArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
}

function pickScore(decision: Record<string, unknown> | null | undefined) {
  const matches = asArray(decision?.face_matches)
  const scores = matches
    .map((item) => Number(item.score))
    .filter((n) => Number.isFinite(n))
  if (!scores.length) return null
  return String(Math.max(...scores).toFixed(2))
}

function pickDni(decision: Record<string, unknown> | null | undefined) {
  const ids = asArray(decision?.id_verifications)
  for (const item of ids) {
    const raw =
      item.identification_number ??
      item.document_number ??
      item.id_number ??
      (item.document && typeof item.document === 'object'
        ? (item.document as { number?: unknown }).number
        : null)
    const digits = String(raw ?? '').replace(/\D/g, '')
    if (/^\d{7,8}$/.test(digits)) return digits
  }
  return null
}

const DECISION_FEATURE_KEYS = [
  'id_verifications',
  'nfc_verifications',
  'liveness_checks',
  'face_matches',
  'aml_screenings',
  'poa_verifications',
  'phone_verifications',
  'email_verifications',
  'ip_analyses',
  'database_validations',
  'reviews',
] as const

function collectWarnings(decision: Record<string, unknown> | null | undefined) {
  if (!decision) return []
  return DECISION_FEATURE_KEYS.flatMap((key) =>
    asArray(decision[key]).flatMap((item) => {
      const list = item.warnings
      if (!Array.isArray(list)) return []
      return list.map((w) => (typeof w === 'string' ? w : JSON.stringify(w)))
    }),
  )
}

function featureApproved(decision: Record<string, unknown> | null | undefined, key: string) {
  return asArray(decision?.[key]).some((item) => String(item.status) === 'Approved')
}

function pickRejection(status: string, decision: Record<string, unknown> | null | undefined) {
  if (status !== 'Declined') return null
  const warnings = collectWarnings(decision)
  if (warnings.length) return warnings.slice(0, 6).join(' · ')
  return 'Didit rechazó la verificación de identidad.'
}

export function parseVendorUserId(vendorData: string | null | undefined) {
  const value = String(vendorData ?? '').trim()
  if (!value) return null
  if (value.startsWith('signup:')) return null
  return value
}

export async function upsertDiditSessionRow(input: {
  sessionId: string
  vendorData: string
  userId?: string | null
  workflowId?: string | null
  status?: string
  verificationUrl?: string | null
  decision?: unknown
  webhookEventId?: string | null
}) {
  const now = new Date()
  const [existing] = await db
    .select()
    .from(diditSession)
    .where(eq(diditSession.sessionId, input.sessionId))
    .limit(1)

  if (existing) {
    await db
      .update(diditSession)
      .set({
        vendorData: input.vendorData || existing.vendorData,
        userId: input.userId ?? existing.userId,
        workflowId: input.workflowId ?? existing.workflowId,
        status: input.status ?? existing.status,
        verificationUrl: input.verificationUrl ?? existing.verificationUrl,
        decision: input.decision === undefined ? existing.decision : input.decision,
        webhookEventId: input.webhookEventId ?? existing.webhookEventId,
        updatedAt: now,
      })
      .where(eq(diditSession.id, existing.id))
    return existing.id
  }

  const id = newId('didit')
  await db.insert(diditSession).values({
    id,
    sessionId: input.sessionId,
    vendorData: input.vendorData,
    userId: input.userId ?? null,
    workflowId: input.workflowId ?? null,
    status: input.status ?? 'Not Started',
    verificationUrl: input.verificationUrl ?? null,
    decision: input.decision ?? null,
    webhookEventId: input.webhookEventId ?? null,
    createdAt: now,
    updatedAt: now,
  })
  return id
}

export async function applyDiditDecision(input: {
  sessionId: string
  vendorData?: string | null
  status: string
  decision?: Record<string, unknown> | null
  webhookEventId?: string | null
  userId?: string | null
  resubmitInfo?: unknown
  webhookType?: string | null
}) {
  const [row] = await db
    .select()
    .from(diditSession)
    .where(eq(diditSession.sessionId, input.sessionId))
    .limit(1)

  if (input.webhookEventId && row?.webhookEventId === input.webhookEventId) {
    return { ok: true as const, duplicate: true as const, userId: row.userId }
  }

  const userId = input.userId ?? row?.userId ?? parseVendorUserId(input.vendorData ?? row?.vendorData)
  await upsertDiditSessionRow({
    sessionId: input.sessionId,
    vendorData: input.vendorData ?? row?.vendorData ?? input.sessionId,
    userId,
    status: input.status,
    decision: input.decision ?? row?.decision,
    webhookEventId: input.webhookEventId,
  })

  if (!userId) {
    return { ok: true as const, pendingSignup: true as const, userId: null }
  }

  const mappedStatus = mapDiditToKyc(input.status)
  if (!mappedStatus) {
    return { ok: true as const, ignored: true as const, userId }
  }

  // Key 6: un cliente solo queda 'approved' con DNI frente, DNI dorso, selfie, prueba de vida aprobada y sesion aprobada.
  // Personal (admin/operadores) queda exento. Si falta algo, el estado queda 'pending' (nunca verificado) y se audita.
  let kycStatus: typeof mappedStatus = mappedStatus
  let resolvedDecision: Record<string, unknown> | null = input.decision ?? null
  let key6Eval: ReturnType<typeof key6Gate> | null = null
  if (mappedStatus === 'approved') {
    const role = await roleOfUser(userId)
    let gate = key6Gate(role, key6InputFromDecision(resolvedDecision, input.status))
    if (!gate.allow && isDiditConfigured()) {
      // El webhook puede llegar sin las capturas: se pide la decision completa antes de decidir.
      try {
        const full = await getDiditDecision(input.sessionId)
        resolvedDecision = full
        gate = key6Gate(role, key6InputFromDecision(full, input.status))
      } catch {
        /* se conserva el bloqueo */
      }
    }
    key6Eval = gate
    if (!gate.allow) kycStatus = 'pending'
  }
  const key6Blocked = key6Eval && !key6Eval.allow ? key6Eval.evaluation : null
  if (key6Blocked) {
    await recordKey6Block({ userId, where: 'didit_decision', evaluation: key6Blocked })
  }
  // Regla DNI<->CUIL: el documento aprobado tiene que ser el de la persona del perfil (el CUIL lleva el DNI en sus 8 digitos centrales).
  // Si no coincide, no queda aprobada: pasa a revision y se audita sin datos personales.
  let identityMismatch: IdentityMismatch | null = null
  if (kycStatus === 'approved') {
    identityMismatch = await identityMismatchFor(userId, pickDni(resolvedDecision)).catch(() => null)
    if (identityMismatch) {
      kycStatus = 'pending'
      await recordIdentityMismatch({ userId, where: 'didit_decision', mismatch: identityMismatch })
    }
  }

  const [existing] = await db
    .select()
    .from(kycVerification)
    .where(eq(kycVerification.userId, userId))
    .limit(1)
  const previousKyc = existing?.status

  if (existing?.status === 'approved' && kycStatus === 'pending') {
    return { ok: true as const, keptApproved: true as const, userId }
  }

  const now = new Date()
  const decision = resolvedDecision
  const expired = input.status === 'Expired' || input.status === 'KYC Expired' || input.status === 'Kyc Expired'
  const previousOcr = ((existing?.ocrData as Record<string, unknown> | null) ?? {}) as Record<string, unknown>
  const previousDidit = (previousOcr.didit as Record<string, unknown> | undefined) ?? {}
  const key6Patch: Record<string, unknown> = key6Eval
    ? {
        key6: key6Eval.allow
          ? { state: 'completo', missing: [], exempt: key6Eval.exempt, where: 'didit_decision', checkedAt: now.toISOString() }
          : key6Record(key6Eval.evaluation, 'didit_decision', now),
      }
    : {}
  const values = {
    provider: 'didit',
    providerReferenceId: input.sessionId,
    status: kycStatus,
    verificationLevel: kycStatus === 'approved' ? 'biometric' : existing?.verificationLevel || 'biometric',
    faceMatchScore: pickScore(decision) ?? existing?.faceMatchScore ?? null,
    dniNumber: pickDni(decision) ?? existing?.dniNumber ?? null,
    cuilVerified: kycStatus === 'approved' ? true : existing?.cuilVerified ?? false,
    phoneVerified: featureApproved(decision, 'phone_verifications') || existing?.phoneVerified || false,
    emailVerified: featureApproved(decision, 'email_verifications') || existing?.emailVerified || false,
    rejectionReason: key6Blocked ? key6Blocked.message : identityMismatch ? identityMismatch.message : pickRejection(input.status, decision),
    reviewedBy: 'didit',
    reviewedAt: kycStatus === 'approved' || kycStatus === 'rejected' ? now : existing?.reviewedAt ?? null,
    expiresAt: expired ? now : existing?.expiresAt ?? null,
    ocrData: {
      ...previousOcr,
      ...key6Patch,
      didit: {
        ...previousDidit,
        sessionId: input.sessionId,
        status: input.status,
        eventId: input.webhookEventId ?? null,
        webhookType: input.webhookType ?? previousDidit.webhookType ?? null,
        decision,
        resubmitInfo: input.resubmitInfo ?? previousDidit.resubmitInfo ?? null,
        reminderNeeded: input.status === 'Abandoned',
        warnings: collectWarnings(decision),
        updatedAt: now.toISOString(),
      },
    },
    updatedAt: now,
  }

  if (existing) {
    // ocrData se fusiona en la base (solo la clave didit): no pisa claves que otro proceso escriba a la vez (p. ej. arcaPadron).
    await db
      .update(kycVerification)
      .set({ ...values, ocrData: ocrMergeSql({ didit: values.ocrData.didit, ...key6Patch }) })
      .where(eq(kycVerification.id, existing.id))
  } else {
    await db.insert(kycVerification).values({
      id: newId('kyc'),
      userId,
      createdAt: now,
      ...values,
    })
  }

  await db
    .update(profile)
    .set({ kycStatus, updatedAt: now })
    .where(eq(profile.userId, userId))

  // Persistir la evidencia biométrica cuando el KYC queda aprobado. Didit sirve
  // las capturas desde URLs efímeras; si no las bajamos, se pierden al expirar.
  // Tolerante a fallos: un error de descarga no debe romper la aprobación.
  if (kycStatus === 'approved' && decision) {
    try {
      const sameSession = existing?.providerReferenceId === input.sessionId
      // Una verificación nueva NO pisa la evidencia anterior: se conserva como versión antes de reemplazar.
      if (!sameSession) await preserveLegacyEvidence(userId)
      const capture = parseDiditCapture(decision, { sessionId: input.sessionId, status: input.status })
      const bundle = kycMediaBundle(capture)
      const liveVideo = capture.liveness
        .flatMap((l) => l.media)
        .find((m) => m.kind === 'video')?.url
      const persisted = await persistKycMedia(
        { front: bundle.front, back: bundle.back, selfie: bundle.selfie, video: liveVideo },
        sameSession
          ? {
              dniFrontImageUrl: existing?.dniFrontImageUrl ?? null,
              dniBackImageUrl: existing?.dniBackImageUrl ?? null,
              selfieImageUrl: existing?.selfieImageUrl ?? null,
              videoUrl: existing?.videoUrl ?? null,
            }
          : null,
      )
      await saveVersionedEvidence({ userId, sessionId: input.sessionId, kycVerificationId: existing?.id ?? null, media: persisted })
      if (
        persisted.dniFrontImageUrl ||
        persisted.dniBackImageUrl ||
        persisted.selfieImageUrl ||
        persisted.videoUrl
      ) {
        await db
          .update(kycVerification)
          .set({ ...persisted, updatedAt: new Date() })
          .where(eq(kycVerification.userId, userId))
      }
    } catch (err) {
      console.warn('[didit] no se pudo persistir la evidencia biométrica:', (err as Error).message)
    }
  }

  if ((kycStatus === 'approved' || kycStatus === 'rejected') && previousKyc !== kycStatus) {
    await notifyKycDecision({ userId, status: kycStatus })
  }

  return { ok: true as const, userId, kycStatus, key6: key6Blocked ? { state: key6Blocked.state, missing: key6Blocked.missing } : undefined }
}

export async function attachDiditSessionToUser(sessionId: string, userId: string) {
  const [row] = await db
    .select()
    .from(diditSession)
    .where(eq(diditSession.sessionId, sessionId))
    .limit(1)
  if (!row) return { ok: false as const, error: 'Sesión Didit no encontrada.' }

  await db
    .update(diditSession)
    .set({ userId, vendorData: userId, updatedAt: new Date() })
    .where(eq(diditSession.id, row.id))

  if (row.status && row.status !== 'Not Started') {
    await applyDiditDecision({
      sessionId,
      vendorData: userId,
      status: row.status,
      decision: (row.decision as Record<string, unknown> | null) ?? null,
      userId,
    })
  }

  return { ok: true as const, status: row.status, url: row.verificationUrl }
}

function shortenFloats(data: unknown): unknown {
  if (Array.isArray(data)) return data.map(shortenFloats)
  if (data !== null && typeof data === 'object') {
    return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, shortenFloats(value)]))
  }
  if (typeof data === 'number' && Number.isFinite(data) && data % 1 === 0) return Math.trunc(data)
  return data
}

function sortKeys(data: unknown): unknown {
  if (Array.isArray(data)) return data.map(sortKeys)
  if (data !== null && typeof data === 'object') {
    return Object.keys(data as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, key) => {
        acc[key] = sortKeys((data as Record<string, unknown>)[key])
        return acc
      }, {})
  }
  return data
}

function safeEqualHex(expected: string, provided: string) {
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(provided, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

function timestampFresh(timestamp: string) {
  const ts = Number.parseInt(timestamp, 10)
  if (!Number.isFinite(ts)) return false
  return Math.abs(Math.floor(Date.now() / 1000) - ts) <= WEBHOOK_MAX_SKEW_SECONDS
}

export function verifyDiditWebhook(input: {
  rawBody: string
  signatureV2?: string | null
  signature?: string | null
  signatureSimple?: string | null
  timestamp?: string | null
}): { ok: true; method: 'v2' | 'raw' | 'simple' } | { ok: false; reason: string } {
  const secret = process.env.DIDIT_WEBHOOK_SECRET?.trim()
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      return { ok: false, reason: 'missing_secret' }
    }
    console.warn('[didit] DIDIT_WEBHOOK_SECRET vacío: se acepta el webhook solo en desarrollo')
    return { ok: true, method: 'simple' }
  }
  if (!input.timestamp) return { ok: false, reason: 'missing_timestamp' }
  if (!timestampFresh(input.timestamp)) return { ok: false, reason: 'stale_timestamp' }

  if (input.signatureV2) {
    try {
      const canonical = JSON.stringify(sortKeys(shortenFloats(JSON.parse(input.rawBody))))
      const expected = createHmac('sha256', secret).update(canonical, 'utf8').digest('hex')
      if (safeEqualHex(expected, input.signatureV2)) return { ok: true, method: 'v2' }
    } catch {
      // Se prueba X-Signature sobre los bytes crudos.
    }
  }

  if (input.signature) {
    const expected = createHmac('sha256', secret).update(input.rawBody, 'utf8').digest('hex')
    if (safeEqualHex(expected, input.signature)) return { ok: true, method: 'raw' }
  }

  if (input.signatureSimple) {
    try {
      const body = JSON.parse(input.rawBody) as Record<string, unknown>
      const canonical = [body.timestamp ?? '', body.session_id ?? '', body.status ?? '', body.webhook_type ?? ''].join(
        ':',
      )
      const expected = createHmac('sha256', secret).update(canonical, 'utf8').digest('hex')
      if (safeEqualHex(expected, input.signatureSimple)) return { ok: true, method: 'simple' }
    } catch {
      return { ok: false, reason: 'invalid_simple_payload' }
    }
  }

  return { ok: false, reason: 'invalid_signature' }
}

function webhookDedupeKey(body: Record<string, unknown>) {
  const eventId = typeof body.event_id === 'string' ? body.event_id.trim() : ''
  if (eventId) return { eventId, dedupeKey: null as string | null }
  const sessionId = String(body.session_id ?? body.business_session_id ?? '').trim()
  const status = String(body.status ?? '')
  const type = String(body.webhook_type ?? '')
  return {
    eventId: `fallback:${sessionId}:${status}:${type}:${body.timestamp ?? ''}`,
    dedupeKey: `${sessionId}:${status}:${type}`,
  }
}

export async function claimDiditWebhookEvent(body: Record<string, unknown>) {
  const { eventId, dedupeKey } = webhookDedupeKey(body)
  const [existing] = await db.select().from(diditWebhookLog).where(eq(diditWebhookLog.eventId, eventId)).limit(1)
  if (existing?.processed) {
    return { eventId, duplicate: true as const, logId: existing.id }
  }

  if (!existing) {
    try {
      const id = newId('didithook')
      await db.insert(diditWebhookLog).values({
        id,
        eventId,
        dedupeKey,
        webhookType: String(body.webhook_type ?? 'unknown'),
        sessionId: String(body.session_id ?? body.business_session_id ?? '') || null,
        status: typeof body.status === 'string' ? body.status : null,
        environment: typeof body.environment === 'string' ? body.environment : null,
        processed: false,
        payload: body,
        createdAt: new Date(),
      })
      return { eventId, duplicate: false as const, logId: id }
    } catch {
      const [race] = await db.select().from(diditWebhookLog).where(eq(diditWebhookLog.eventId, eventId)).limit(1)
      if (race?.processed) return { eventId, duplicate: true as const, logId: race.id }
      if (dedupeKey) {
        const [same] = await db.select().from(diditWebhookLog).where(eq(diditWebhookLog.dedupeKey, dedupeKey)).limit(1)
        if (same?.processed) return { eventId: same.eventId, duplicate: true as const, logId: same.id }
      }
      return { eventId, duplicate: false as const, logId: race?.id ?? null }
    }
  }

  return { eventId, duplicate: false as const, logId: existing.id }
}

export async function markDiditWebhookProcessed(eventId: string) {
  await db
    .update(diditWebhookLog)
    .set({ processed: true, processedAt: new Date() })
    .where(eq(diditWebhookLog.eventId, eventId))
}

async function applyEntityEvent(body: Record<string, unknown>) {
  const vendorData = typeof body.vendor_data === 'string' ? body.vendor_data : null
  const userId = parseVendorUserId(vendorData)
  const entityStatus = String(body.status ?? '')
  const now = new Date()

  if (userId && (entityStatus === 'FLAGGED' || entityStatus === 'BLOCKED')) {
    const [existing] = await db.select().from(kycVerification).where(eq(kycVerification.userId, userId)).limit(1)
    const previous = ((existing?.ocrData as Record<string, unknown> | null) ?? {}) as Record<string, unknown>
    const values = {
      status: entityStatus === 'BLOCKED' ? ('rejected' as const) : ('reviewing' as const),
      rejectionReason:
        entityStatus === 'BLOCKED'
          ? 'Didit bloqueó la entidad de identidad.'
          : 'Didit marcó la entidad para revisión.',
      ocrData: {
        ...previous,
        diditEntity: {
          status: entityStatus,
          previousStatus: body.previous_status ?? null,
          eventId: body.event_id ?? null,
          updatedAt: now.toISOString(),
        },
      },
      updatedAt: now,
    }
    if (existing) {
      await db.update(kycVerification).set(values).where(eq(kycVerification.id, existing.id))
    }
    await db
      .update(profile)
      .set({ kycStatus: values.status, updatedAt: now })
      .where(eq(profile.userId, userId))
  }

  const vendorBusinessId = typeof body.vendor_business_id === 'string' ? body.vendor_business_id : null
  if (vendorBusinessId) {
    const [row] = await db.select({ id: merchant.id }).from(merchant).where(eq(merchant.id, vendorBusinessId)).limit(1)
    if (row && (entityStatus === 'FLAGGED' || entityStatus === 'BLOCKED')) {
      await db
        .update(merchant)
        .set({
          status: entityStatus === 'BLOCKED' ? 'rejected' : 'pending',
          updatedAt: now,
        })
        .where(eq(merchant.id, row.id))
    }
  }
}

export async function processDiditWebhook(body: Record<string, unknown>) {
  const webhookType = String(body.webhook_type ?? '')
  const sessionId = String(body.session_id ?? body.business_session_id ?? '').trim()
  const status = String(body.status ?? (body.decision && typeof body.decision === 'object'
    ? (body.decision as { status?: unknown }).status
    : '') ?? '')

  switch (webhookType) {
    case 'status.updated':
    case 'data.updated': {
      if (!sessionId) return { ok: true as const, ignored: 'sin_sesion' }
      if (!status) return { ok: true as const, ignored: 'sin_estado' }
      const decision =
        body.decision && typeof body.decision === 'object' ? (body.decision as Record<string, unknown>) : null
      return applyDiditDecision({
        sessionId,
        vendorData: typeof body.vendor_data === 'string' ? body.vendor_data : null,
        status,
        decision,
        webhookEventId: typeof body.event_id === 'string' ? body.event_id : null,
        resubmitInfo: body.resubmit_info ?? null,
        webhookType,
      })
    }
    case 'user.status.updated':
    case 'user.data.updated':
    case 'business.status.updated':
    case 'business.data.updated':
      await applyEntityEvent(body)
      return { ok: true as const, entity: webhookType, status }
    case 'activity.created':
      return { ok: true as const, activity: true as const }
    case 'transaction.created':
    case 'transaction.status.updated':
      return {
        ok: true as const,
        transaction: true as const,
        transactionId: body.transaction_id ?? body.txn_id ?? null,
        status,
      }
    default:
      return { ok: true as const, ignored: webhookType || 'unknown' }
  }
}

export function listDiditWorkflows() {
  return diditFetch<{ results?: DiditWorkflow[] }>('/v3/workflows/?limit=50')
}

export async function createDiditWebhookDestination(webhookUrl: string) {
  return diditFetch<{
    id?: string
    secret_shared_key?: string
    webhook_url?: string
  }>('/v3/webhook/destinations/', {
    method: 'POST',
    body: JSON.stringify({
      webhook_url: webhookUrl,
      webhook_version: 'v3',
      subscribed_events: [...DIDIT_WEBHOOK_EVENTS],
    }),
  })
}
