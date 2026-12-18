/** Guardas puras contra transferencias duplicadas (sin base de datos: las usan las acciones y las pruebas). */

export type TransferRow = { status: string; installmentId: string | null; gatewayResponse: unknown }

export function installmentIdsOf(row: TransferRow): string[] {
  const g = (row.gatewayResponse && typeof row.gatewayResponse === 'object' ? row.gatewayResponse : {}) as { installment_ids?: unknown }
  const fromMeta = Array.isArray(g.installment_ids) ? g.installment_ids.filter((x): x is string => typeof x === 'string') : []
  return fromMeta.length ? fromMeta : row.installmentId ? [row.installmentId] : []
}

/**
 * ¿Ya hay una transferencia de esta persona que cubra alguna de estas cuotas?
 * 'paid' = ya acreditada; 'pending' = informada y en revisión. Las rechazadas/vencidas no cuentan.
 */
export function transferOverlap(existing: TransferRow[], ids: string[]): 'paid' | 'pending' | null {
  const wanted = new Set(ids)
  let pending = false
  for (const row of existing) {
    if (!installmentIdsOf(row).some((i) => wanted.has(i))) continue
    if (row.status === 'paid') return 'paid'
    if (row.status === 'pending_review' || row.status === 'processing') pending = true
  }
  return pending ? 'pending' : null
}

export const TRANSFER_OVERLAP_MESSAGE = {
  paid: 'Ya hay una transferencia acreditada para alguna de estas cuotas.',
  pending: 'Ya informaste una transferencia para alguna de estas cuotas y está en revisión. Esperá la conciliación o escribinos si hubo un error.',
} as const

/** Conciliar una transferencia cuyas cuotas ya están todas pagadas la dejaría pendiente para siempre: hay que rechazarla por duplicada. */
export function allInstallmentsAlreadyPaid(statuses: Array<string | null | undefined>): boolean {
  return statuses.length > 0 && statuses.every((s) => s === 'paid')
}
