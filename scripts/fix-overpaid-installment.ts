// Corrige un pago acreditado de mas (cuota saldada dos veces): aplica la transferencia sobrante a la proxima cuota pendiente
// del mismo credito, con comprobante y auditoria, igual que al conciliar. Por defecto ENSAYO (ROLLBACK); --apply confirma.
//   npx tsx scripts/fix-overpaid-installment.ts --env-file .env.local --payment-suffix <ultimos 8 del id> --backup <ruta.json> --actor-note "<motivo>" [--apply]
import { writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { connect, hostOf, resolveDatabaseUrl } from './lib-ops-db'

const argv = process.argv.slice(2)
const opt = (n: string) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined)
const APPLY = argv.includes('--apply')

async function main() {
  const suffix = opt('--payment-suffix')
  const backup = opt('--backup')
  const note = opt('--actor-note')
  if (!suffix || suffix.length < 6 || !backup || !note) throw new Error('Faltan --payment-suffix (6+ caracteres), --backup y --actor-note.')
  const url = resolveDatabaseUrl(opt('--env-file'))
  console.log(`${APPLY ? 'APLICA' : 'ENSAYO'}. Host: ${hostOf(url)}`)
  const c = await connect(url)
  try {
    await c.query('BEGIN')
    const pays = (await c.query(`select * from payment where right(id, $1) = $2 for update`, [suffix.length, suffix])).rows
    if (pays.length !== 1) throw new Error(`El sufijo debe identificar un solo pago (encontrados: ${pays.length}).`)
    const pay = pays[0]
    if (pay.status !== 'paid') throw new Error('El pago no esta acreditado.')
    if ((await c.query(`select 1 from payment_receipt where "paymentId"=$1`, [pay.id])).rowCount) throw new Error('El pago ya tiene comprobante: no se toca.')
    const loan = (await c.query(`select id, status, "userId" from loan where id=$1 for update`, [pay.loanId])).rows[0]
    if (!loan || loan.status !== 'active') throw new Error('El credito no esta vigente.')
    const insts = (await c.query(`select * from installment where "loanId"=$1 order by number for update`, [loan.id])).rows
    // La cuota original debe estar saldada por OTRO pago acreditado (si no, no hay cobro de mas).
    const orig = insts.find((i) => i.id === pay.installmentId)
    const other = orig
      ? (await c.query(`select 1 from payment where id<>$1 and status='paid' and ("installmentId"=$2 or "gatewayResponse"->'installment_ids' ? $2)`, [pay.id, orig.id])).rowCount
      : 0
    if (!orig || orig.status !== 'paid' || !other) throw new Error('La cuota original no esta saldada por otro pago: no hay cobro de mas.')
    const next = insts.find((i) => i.status === 'pending' || i.status === 'overdue')
    if (!next) throw new Error('No hay cuota pendiente donde aplicar.')
    if (Math.abs(Number(next.amount) - Number(pay.amount)) > 0.01) throw new Error('El importe del pago no coincide con la cuota pendiente.')

    writeFileSync(backup, JSON.stringify({ at: new Date().toISOString(), payment: pay, installmentBefore: next, originalInstallment: orig }, null, 1))
    const now = new Date()
    await c.query(`update installment set status='paid', "paidAt"=$2 where id=$1`, [next.id, now])
    const gw = {
      ...(pay.gatewayResponse ?? {}),
      installment_ids: [next.id],
      reassigned: { from: orig.id, to: next.id, at: now.toISOString(), reason: 'cuota original ya saldada por otro pago; transferencia aplicada a la proxima cuota' },
    }
    await c.query(`update payment set "installmentId"=$2, "gatewayResponse"=$3::jsonb, "updatedAt"=$4 where id=$1`, [pay.id, next.id, JSON.stringify(gw), now])
    await c.query(
      `insert into payment_receipt (id, "receiptNumber", "receiptType", "userId", "paymentId", "loanId", "installmentId", amount, currency, "paidAt", "issuedAt", "createdAt")
       values ($1,$2,'payment',$3,$4,$5,$6,$7,'ARS',$8,$8,$8)`,
      [randomUUID(), `C-${Date.now().toString().slice(-10)}`, pay.userId, pay.id, loan.id, next.id, Number(pay.amount).toFixed(2), now],
    )
    const left = (await c.query(`select count(*)::int n from installment where "loanId"=$1 and status not in ('paid')`, [loan.id])).rows[0].n
    if (left === 0) await c.query(`update loan set status='paid', "updatedAt"=$2 where id=$1`, [loan.id, now])
    await c.query(
      `insert into admin_audit_log (id, "actorUserId", "actorEmail", action, "entityType", "entityId", "targetUserId", severity, summary, changes)
       values ($1, null, 'script:fix-overpaid-installment', 'PAYMENT_REASSIGNED', 'payment', $2, $3, 'warning', $4, $5::jsonb)`,
      [randomUUID(), pay.id, pay.userId, `Pago de mas aplicado a la cuota ${next.number}: ${note}`, JSON.stringify({ fromInstallment: orig.number, toInstallment: next.number, amount: pay.amount })],
    )
    console.log(`Cuota ${orig.number} ya saldada por otro pago; transferencia aplicada a la cuota ${next.number} ($${Number(pay.amount).toFixed(2)}), comprobante emitido, auditoria registrada.`)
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
