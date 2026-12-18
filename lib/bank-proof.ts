import { createHash, randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'

/**
 * Comprobante bancario que respalda la validación manual de una cuenta (captura de home banking, constancia de CBU, PDF del banco).
 * Se guarda con su hash SHA-256 y no se modifica: cada carga es un registro nuevo.
 */
let ensured = false
async function ensureBankProofSchema() {
  if (ensured) return
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS bank_proof (
      id text PRIMARY KEY,
      "userId" text NOT NULL,
      "bankAccountId" text NOT NULL,
      mime text NOT NULL,
      "sizeBytes" integer NOT NULL,
      sha256 char(64) NOT NULL,
      data bytea NOT NULL,
      "uploadedBy" text NOT NULL,
      "createdAt" timestamptz NOT NULL DEFAULT now()
    )
  `)
  await db.execute(sql`CREATE INDEX IF NOT EXISTS bank_proof_account_idx ON bank_proof ("bankAccountId")`)
  ensured = true
}

export const BANK_PROOF_MAX_BYTES = 6 * 1024 * 1024

export type BankProofMeta = { id: string; userId: string; bankAccountId: string; mime: string; sizeBytes: number; sha256: string; uploadedBy: string; createdAt: Date }

export async function storeBankProof(input: { userId: string; bankAccountId: string; bytes: Buffer; mime: string; uploadedBy: string }): Promise<{ id: string; sha256: string }> {
  await ensureBankProofSchema()
  const id = `bp_${randomUUID()}`
  const sha256 = createHash('sha256').update(input.bytes).digest('hex')
  await db.execute(sql`
    INSERT INTO bank_proof (id, "userId", "bankAccountId", mime, "sizeBytes", sha256, data, "uploadedBy")
    VALUES (${id}, ${input.userId}, ${input.bankAccountId}, ${input.mime}, ${input.bytes.byteLength}, ${sha256}, ${input.bytes}, ${input.uploadedBy})
  `)
  return { id, sha256 }
}

export async function getBankProofMeta(id: string): Promise<BankProofMeta | null> {
  await ensureBankProofSchema()
  const res = await db.execute(sql`SELECT id, "userId", "bankAccountId", mime, "sizeBytes", sha256, "uploadedBy", "createdAt" FROM bank_proof WHERE id = ${id} LIMIT 1`)
  const r = (res as unknown as { rows: Array<Record<string, unknown>> }).rows[0]
  if (!r) return null
  return {
    id: String(r.id),
    userId: String(r.userId),
    bankAccountId: String(r.bankAccountId),
    mime: String(r.mime),
    sizeBytes: Number(r.sizeBytes),
    sha256: String(r.sha256).trim(),
    uploadedBy: String(r.uploadedBy),
    createdAt: new Date(r.createdAt as string),
  }
}

/** Devuelve los bytes solo si el hash guardado coincide con el contenido (integridad). */
export async function readBankProof(id: string): Promise<{ meta: BankProofMeta; bytes: Buffer } | null> {
  const meta = await getBankProofMeta(id)
  if (!meta) return null
  const res = await db.execute(sql`SELECT data FROM bank_proof WHERE id = ${id} LIMIT 1`)
  const raw = (res as unknown as { rows: Array<{ data: Buffer | Uint8Array }> }).rows[0]?.data
  if (!raw) return null
  const bytes = Buffer.from(raw)
  if (createHash('sha256').update(bytes).digest('hex') !== meta.sha256) return null
  return { meta, bytes }
}

export async function listBankProofs(userId: string): Promise<BankProofMeta[]> {
  await ensureBankProofSchema()
  const res = await db.execute(sql`SELECT id, "userId", "bankAccountId", mime, "sizeBytes", sha256, "uploadedBy", "createdAt" FROM bank_proof WHERE "userId" = ${userId} ORDER BY "createdAt" DESC`)
  return (res as unknown as { rows: Array<Record<string, unknown>> }).rows.map((r) => ({
    id: String(r.id), userId: String(r.userId), bankAccountId: String(r.bankAccountId), mime: String(r.mime), sizeBytes: Number(r.sizeBytes),
    sha256: String(r.sha256).trim(), uploadedBy: String(r.uploadedBy), createdAt: new Date(r.createdAt as string),
  }))
}
