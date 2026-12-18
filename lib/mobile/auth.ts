import { eq } from 'drizzle-orm'
import { hashPassword, verifyPassword } from 'better-auth/crypto'
import { and } from 'drizzle-orm'
import { db } from '@/lib/db'
import { account, profile, user as userTable } from '@/lib/db/schema'
import { getRoleForUser, newId } from '@/lib/session'
import { checkMobileSignup } from '@/lib/mobile/signup-check'
import { bearerFromRequest, passwordFingerprint, signMobileToken, verifyMobileToken } from '@/lib/mobile/jwt'

/** IP del caller para las rutas mobile (login/signup/reset no tienen sesión todavía). */
export function mobileClientKey(req: Request): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'unknown'
}

export type MobileAuthUser = {
  id: string
  email: string
  name: string
  status: string
  role: string
}

async function resolveAuthStatus(userId: string, banned?: boolean | null): Promise<string> {
  if (banned) return 'BANNED'
  const [prof] = await db
    .select({ dni: profile.dni, cuil: profile.cuil })
    .from(profile)
    .where(eq(profile.userId, userId))
    .limit(1)
  if (!prof?.dni || !prof?.cuil) return 'PENDING_VERIFICATION'
  return 'ACTIVE'
}

async function toAuthUser(row: {
  id: string
  email: string
  name: string
  banned?: boolean | null
  role?: string | null
}): Promise<MobileAuthUser> {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    status: await resolveAuthStatus(row.id, row.banned),
    role: row.role || 'customer',
  }
}

// Mismo mensaje y mismo trabajo en todos los fallos: no se puede saber si un email existe
// ni si la cuenta está suspendida mirando el texto o el tiempo de respuesta.
const INVALID_CREDENTIALS = 'Credenciales inválidas'
let dummyHash: Promise<string> | null = null

export async function mobileLogin(email: string, password: string) {
  const emailNorm = email.toLowerCase().trim()
  const [usr] = await db.select().from(userTable).where(eq(userTable.email, emailNorm)).limit(1)
  if (!usr) {
    dummyHash ??= hashPassword('dummy-password-for-timing')
    await verifyPassword({ hash: await dummyHash, password })
    throw new Error(INVALID_CREDENTIALS)
  }
  if (usr.banned) {
    await verifyPassword({ hash: await (dummyHash ??= hashPassword('dummy-password-for-timing')), password })
    throw new Error(INVALID_CREDENTIALS)
  }

  const [acc] = await db
    .select()
    .from(account)
    .where(and(eq(account.userId, usr.id), eq(account.providerId, 'credential')))
    .limit(1)
  if (!acc?.password) throw new Error(INVALID_CREDENTIALS)

  const ok = await verifyPassword({ hash: acc.password, password })
  if (!ok) throw new Error(INVALID_CREDENTIALS)

  const role = await getRoleForUser(usr.id)
  const token = signMobileToken({ userId: usr.id, email: usr.email, pv: passwordFingerprint(acc.password) })
  return { token, user: await toAuthUser({ ...usr, role }) }
}

export async function mobileSignup(email: string, password: string, name: string) {
  const check = checkMobileSignup(email, password, name)
  if (!check.ok) throw new Error(check.message)
  const emailNorm = check.email
  const display = check.name || emailNorm.split('@')[0]

  const [existing] = await db.select({ id: userTable.id }).from(userTable).where(eq(userTable.email, emailNorm)).limit(1)
  if (existing) throw new Error('El email ya está registrado')

  const now = new Date()
  const userId = newId('user')
  const hashed = await hashPassword(password)

  await db.insert(userTable).values({
    id: userId,
    email: emailNorm,
    name: display,
    emailVerified: false,
    role: 'customer',
    createdAt: now,
    updatedAt: now,
  })
  await db.insert(account).values({
    id: newId('acc'),
    userId,
    accountId: userId,
    providerId: 'credential',
    password: hashed,
    createdAt: now,
    updatedAt: now,
  })
  await db.insert(profile).values({
    id: newId('prof'),
    userId,
    role: 'customer',
    kycStatus: 'pending',
    createdAt: now,
    updatedAt: now,
  })

  const token = signMobileToken({ userId, email: emailNorm, pv: passwordFingerprint(hashed) })
  return {
    token,
    user: await toAuthUser({ id: userId, email: emailNorm, name: display, role: 'customer' }),
  }
}

export async function mobileMe(userId: string) {
  const [usr] = await db.select().from(userTable).where(eq(userTable.id, userId)).limit(1)
  if (!usr) throw new Error('Usuario no encontrado')
  const role = await getRoleForUser(usr.id)
  return { user: await toAuthUser({ ...usr, role }) }
}

export async function requireMobileUserId(req: Request): Promise<string> {
  const token = bearerFromRequest(req)
  if (!token) throw new Error('unauthorized')
  const payload = verifyMobileToken(token)
  if (!payload?.sub) throw new Error('unauthorized')

  const [usr] = await db
    .select({ id: userTable.id, banned: userTable.banned })
    .from(userTable)
    .where(eq(userTable.id, payload.sub))
    .limit(1)
  if (!usr || usr.banned) throw new Error('unauthorized')
  // Token ligado a la contraseña vigente: si se cambió o restableció, el token anterior deja de valer.
  const [acc] = await db
    .select({ password: account.password })
    .from(account)
    .where(and(eq(account.userId, usr.id), eq(account.providerId, 'credential')))
    .limit(1)
  if (!payload.pv || payload.pv !== passwordFingerprint(acc?.password)) throw new Error('unauthorized')
  return usr.id
}
