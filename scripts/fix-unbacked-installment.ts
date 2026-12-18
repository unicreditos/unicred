// Regulariza una cuota marcada como pagada SIN pago acreditado, cuando el cobro real esta confirmado: acredita el intento de pago
// de esa cuota (mismo importe, creado minutos antes de que la cuota se marcara), emite el comprobante y deja auditoria.
// No cambia la cuota. Por defecto ENSAYO (ROLLBACK); --apply confirma.
//   npx tsx scripts/fix-unbacked-installment.ts --env-file .env.local --installment-suffix <ultimos 6> --payment-suffix <ultimos 8> --backup <ruta.json> --actor-note "<motivo>" [--apply]
import { writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { connect, hostOf, resolveDatabaseUrl } from './lib-ops-db'

const argv = process.argv.slice(2)
const opt = (n: string) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined)
const APPLY = argv.includes('--apply')

async function main() {
  const instSuffix = opt('--installment-suffix')
  const paySuffix = opt('--payment-suffix')
  const backup = opt('--backup')
  const note = opt('--actor-note')
  if (!instSuffix || instSuffix.length < 6 || !paySuffix || paySuffix.length < 6 || !backup || !note) {
    throw new Error('Faltan --installment-suffix, --payment-suffix (6+ caracteres), --backup y --actor-note.')
  }
  const url = resolveDatabaseUrl(opt('--env-file'))
  console.log(`${APPLY ? 'APLICA' : 'ENSAYO'}. Host: ${hostOf(url)}`)
  const c = await connect(url)
  try {
    await c.query('BEGIN')
    const insts = (await c.query(`select * from installment where right(id, $1) = $2 for update`, [instSuffix.length, instSuffix])).rows
    if (insts.length !== 1) throw new Error(`El sufijo de cuota debe identificar una sola cuota (encontradas: ${insts.length}).`)
    const inst = insts[0]
    if (inst.status !== 'paid' || !inst.paidAt) throw new Error('La cuota no figura pagada.')
    const backed = (
      await c.query(`select 1 from payment where status='paid' and ("installmentId"=$1 or "gatewayResponse"->'installment_ids' ? $1)`, [inst.id])
    ).rowCount
    if (backed) throw new Error('La cuota ya tiene un pago acreditado: no hay nada que regularizar.')
    const pays = (await c.query(`select * from payment where right(id, $1) = $2 for update`, [paySuffix.length, paySuffix])).rows
    if (pays.length !== 1) throw new Error(`El sufijo de pago debe identificar un solo pago (encontrados: ${pays.length}).`)
    const pay = pays[0]
    if (pay.installmentId !== inst.id || pay.loanId !== inst.loanId) throw new Error('El pago no corresponde a esa cuota.')
    if (pay.status === 'paid') throw new Error('El pago ya esta acreditado.')
    if (Math.abs(Number(pay.amount) - Number(inst.amount)) > 0.01) throw new Error('El importe del pago no coincide con la cuota.')
    if ((await c.query(`select 1 from payment_receipt where "paymentId"=$1`, [pay.id])).rowCount) throw new Error('El pago ya tiene comprobante.')

    writeFileSync(backup, JSON.stringify({ at: new Date().toISOString(), paymentBefore: pay, installment: inst }, null, 1))
    const now = new Date()
    const paidAt = inst.paidAt as Date
    const gw = {
      ...(pay.gatewayResponse ?? {}),
      manual_reconciliation: { at: now.toISOString(), note, previousStatus: pay.status },
    }
    await c.query(
      `update payment set status='paid', "paidAt"=$2, "failureReason"=null, notes=$3, "gatewayResponse"=$4::jsonb, "updatedAt"=$5 where id=$1`,
      [pay.id, paidAt, `Acreditacion regularizada manualmente: ${note}`, JSON.stringify(gw), now],
    )
    await c.query(
      `insert into payment_receipt (id, "receiptNumber", "receiptType", "userId", "paymentId", "loanId", "installmentId", amount, currency, "paidAt", "issuedAt", "createdAt")
       values ($1,$2,'payment',$3,$4,$5,$6,$7,'ARS',$8,$9,$9)`,
      [randomUUID(), `C-${Date.now().toString().slice(-10)}`, pay.userId, pay.id, inst.loanId, inst.id, Number(pay.amount).toFixed(2), paidAt, now],
    )
    await c.query(
      `insert into admin_audit_log (id, "actorUserId", "actorEmail", action, "entityType", "entityId", "targetUserId", severity, summary, changes)
       values ($1, null, 'script:fix-unbacked-installment', 'PAYMENT_RECONCILED_MANUAL', 'payment', $2, $3, 'warning', $4, $5::jsonb)`,
      [
        randomUUID(),
        pay.id,
        pay.userId,
        `Cuota ${inst.number} sin pago acreditado regularizada: ${note}`,
        JSON.stringify({ installment: inst.number, amount: pay.amount, previousStatus: pay.status }),
      ],
    )
    console.log(`Cuota ${inst.number}: pago ${pay.status} -> paid ($${Number(pay.amount).toFixed(2)}), comprobante emitido, auditoria registrada.`)
    if (APPLY) {
      await c.query('COMMIT')
      console.log('CONFIRMADO.')
    } else {
      await c.query('ROLLBACK')
      console.log('Ensayo: nada se guardo.')
    }
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    await c.end()
  }
}
main().catch((e) => {
  console.error(e.message)
  process.exit(1)
})
