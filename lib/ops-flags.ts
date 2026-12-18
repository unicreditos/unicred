import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import {
  CONTINGENCY_KEY,
  contingencyFromEnv,
  mergeContingency,
  type ContingencyFlag,
  type ContingencyState,
} from '@/lib/ops-flags-core'

export * from '@/lib/ops-flags-core'

let ensured = false
let cache: { at: number; value: ContingencyState } | null = null
const TTL_MS = 15_000

/** Crea ops_flag si falta (mismo patrón que ensureAuditSchema). */
async function ensureOpsFlagSchema() {
  if (ensured) return
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS ops_flag (
      key text PRIMARY KEY,
      value text NOT NULL,
      "updatedAt" timestamptz NOT NULL DEFAULT now(),
      "updatedBy" text
    )
  `)
  ensured = true
}

/** Estado de contingencia. Nunca lanza: si la base falla, vale solo lo que fuerza el entorno. */
export async function getContingency(opts: { fresh?: boolean } = {}): Promise<ContingencyState> {
  const envState = contingencyFromEnv()
  if (!opts.fresh && cache && Date.now() - cache.at < TTL_MS) return cache.value
  try {
    await ensureOpsFlagSchema()
    const res = await db.execute(sql`SELECT key, value FROM ops_flag WHERE key LIKE 'contingency.%'`)
    const rows = ((res as unknown as { rows?: unknown[] }).rows ?? []) as Array<{ key: string; value: string }>
    const value = mergeContingency(envState, rows)
    cache = { at: Date.now(), value }
    return value
  } catch {
    return mergeContingency(envState, [])
  }
}

export async function setContingency(flag: ContingencyFlag, on: boolean, actorUserId: string): Promise<void> {
  await ensureOpsFlagSchema()
  await db.execute(sql`
    INSERT INTO ops_flag (key, value, "updatedAt", "updatedBy")
    VALUES (${CONTINGENCY_KEY[flag]}, ${on ? 'on' : 'off'}, now(), ${actorUserId})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, "updatedAt" = now(), "updatedBy" = EXCLUDED."updatedBy"
  `)
  cache = null
}
