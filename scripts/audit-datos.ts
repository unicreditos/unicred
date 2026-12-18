// Auditoria de integridad de datos. SOLO LECTURA: BEGIN READ ONLY + ROLLBACK (la base no puede escribirse).
// Muestra conteos y, como mucho, 5 ids recortados por control; nunca nombres, DNI, CUIL, CBU ni importes de personas.
//   npx tsx scripts/audit-datos.ts --env-file .env.local
import { hostOf, readOnly, resolveDatabaseUrl } from './lib-ops-db'

const argv = process.argv.slice(2)
const envFile = argv.includes('--env-file') ? argv[argv.indexOf('--env-file') + 1] : undefined

type Check = { area: string; id: string; title: string; severity: 'alta' | 'media' | 'baja'; sql: string }
const D = (c: string) => `regexp_replace(coalesce(${c},''),'\\D','','g')`
/** CUIL de persona: 11 digitos y prefijo 20, 23, 24 o 27. */
const PERSON_CUIL = (c: string) => `(length(${D(c)})=11 and left(${D(c)},2) in ('20','23','24','27'))`
/** Los 8 digitos centrales del CUIL (el DNI), sin ceros a la izquierda. */
const DNI_OF = (c: string) => `ltrim(substr(${D(c)},3,8),'0')`

const CHECKS: Check[] = [
  // ---- Identidad
  { area: 'Identidad', id: 'I1', severity: 'alta', title: 'Usuarios con el mismo email (sin distinguir mayúsculas)', sql: `select lower(email) k, count(*) n from "user" group by 1 having count(*)>1` },
  { area: 'Identidad', id: 'I2', severity: 'alta', title: 'DNI repetido en perfiles de personas distintas', sql: `select ${D('dni')} k, count(*) n from profile where ${D('dni')}<>'' group by 1 having count(*)>1` },
  { area: 'Identidad', id: 'I3', severity: 'alta', title: 'CUIL repetido en perfiles de personas distintas', sql: `select ${D('cuil')} k, count(*) n from profile where ${D('cuil')}<>'' group by 1 having count(*)>1` },
  { area: 'Identidad', id: 'I4', severity: 'alta', title: 'Identidad de cliente aprobada sin DNI o sin CUIL en el perfil (personal y comercios quedan fuera: su identidad no es personal)', sql: `select p."userId" k, 1 n from profile p where p."kycStatus"='approved' and p.role='customer' and exists (select 1 from "user" u where u.id=p."userId") and (${D('p.dni')}='' or ${D('p.cuil')}='')` },
  { area: 'Identidad', id: 'I5', severity: 'alta', title: 'Estado de identidad distinto entre perfil y verificación', sql: `select p."userId" k, 1 n from profile p join kyc_verification v on v."userId"=p."userId" where (p."kycStatus"='approved') <> (v.status='approved')` },
  // Regla DNI<->CUIL: el CUIL de una persona es PP+DNI(8 digitos)+V, asi que el DNI siempre esta en los 8 digitos centrales (nunca al final).
  { area: 'Identidad', id: 'I13', severity: 'alta', title: 'DNI del perfil distinto del DNI que lleva su CUIL (digitos 3 a 10)', sql: `select p."userId" k, 1 n from profile p where ${PERSON_CUIL('p.cuil')} and ${D('p.dni')}<>'' and ${DNI_OF('p.cuil')}<>ltrim(${D('p.dni')},'0')` },
  { area: 'Identidad', id: 'I14', severity: 'alta', title: 'DNI leido del documento (verificación) distinto del DNI que lleva el CUIL del perfil', sql: `select p."userId" k, 1 n from profile p join kyc_verification v on v."userId"=p."userId" where v.status='approved' and ${PERSON_CUIL('p.cuil')} and ${D('v."dniNumber"')}<>'' and ${DNI_OF('p.cuil')}<>ltrim(${D('v."dniNumber"')},'0')` },
  { area: 'Cuentas', id: 'C2b', severity: 'alta', title: 'DNI del titular de la cuenta distinto del DNI que lleva su propio CUIL', sql: `select b.id k, 1 n from bank_account b where ${PERSON_CUIL('b."holderCuil"')} and ${D('b."holderDocumentNumber"')}<>'' and ${DNI_OF('b."holderCuil"')}<>ltrim(${D('b."holderDocumentNumber"')},'0')` },
  { area: 'Identidad', id: 'I6', severity: 'alta', title: 'DNI del perfil distinto del DNI leído en la verificación', sql: `select p."userId" k, 1 n from profile p join kyc_verification v on v."userId"=p."userId" where v.status='approved' and ${D('v."dniNumber"')}<>'' and ${D('p.dni')}<>'' and ${D('v."dniNumber"')}<>${D('p.dni')}` },
  { area: 'Identidad', id: 'I7', severity: 'media', title: 'Verificación de cliente aprobada sin fotos del DNI o selfie guardadas (personal exento)', sql: `select v."userId" k, 1 n from kyc_verification v join profile pr on pr."userId"=v."userId" and pr.role='customer' where v.status='approved' and exists (select 1 from "user" u where u.id=v."userId") and (coalesce(v."dniFrontImageUrl",'')='' or coalesce(v."dniBackImageUrl",'')='' or coalesce(v."selfieImageUrl",'')='')` },
  { area: 'Identidad', id: 'I8', severity: 'media', title: 'Verificación de Didit aprobada sin sesión de Didit asociada', sql: `select v."userId" k, 1 n from kyc_verification v where v.status='approved' and v.provider='didit' and coalesce(v."providerReferenceId",'')=''` },
  { area: 'Identidad', id: 'I9', severity: 'media', title: 'Verificación aprobada sin datos extraídos (OCR) ni puntaje facial', sql: `select v."userId" k, 1 n from kyc_verification v where v.status='approved' and v.provider='didit' and v."ocrData" is null and v."faceMatchScore" is null` },
  { area: 'Identidad', id: 'I10', severity: 'media', title: 'Personas con más de una verificación (kyc_verification)', sql: `select "userId" k, count(*) n from kyc_verification group by 1 having count(*)>1` },
  { area: 'Identidad', id: 'I11', severity: 'media', title: 'Sesión de Didit aprobada pero la verificación no está aprobada', sql: `select s."userId" k, 1 n from didit_session s join kyc_verification v on v."userId"=s."userId" where s.status='Approved' and v.status<>'approved' and not exists (select 1 from didit_session s2 where s2."userId"=s."userId" and s2.status<>'Approved' and s2."createdAt">s."createdAt")` },
  { area: 'Identidad', id: 'I12', severity: 'baja', title: 'Perfiles sin usuario (huérfanos)', sql: `select p."userId" k, 1 n from profile p left join "user" u on u.id=p."userId" where u.id is null` },
  // ---- Cuentas bancarias
  { area: 'Cuentas', id: 'C1', severity: 'alta', title: 'Mismo CBU/CVU cargado por personas distintas', sql: `select coalesce(nullif(cbu,''),cvu) k, count(distinct "userId") n from bank_account where coalesce(nullif(cbu,''),cvu) is not null group by 1 having count(distinct "userId")>1` },
  { area: 'Cuentas', id: 'C2', severity: 'alta', title: 'Cuenta verificada cuyo titular no es la persona (CUIL distinto)', sql: `select b."userId" k, 1 n from bank_account b join profile p on p."userId"=b."userId" where b."isVerified" and ${D('b."holderCuil"')}<>'' and ${D('p.cuil')}<>'' and ${D('b."holderCuil"')}<>${D('p.cuil')}` },
  { area: 'Cuentas', id: 'C3', severity: 'media', title: 'Cuenta verificada sin CBU ni CVU', sql: `select b."userId" k, 1 n from bank_account b where b."isVerified" and coalesce(b.cbu,'')='' and coalesce(b.cvu,'')=''` },
  { area: 'Cuentas', id: 'C4', severity: 'media', title: 'Personas con más de una cuenta principal activa', sql: `select "userId" k, count(*) n from bank_account where "isPrimary" and "isActive" group by 1 having count(*)>1` },
  // ---- Créditos
  { area: 'Créditos', id: 'L1', severity: 'alta', title: 'Crédito vigente sin cuotas', sql: `select l.id k, 1 n from loan l where l.status='active' and not exists (select 1 from installment i where i."loanId"=l.id)` },
  { area: 'Créditos', id: 'L1b', severity: 'baja', title: 'Crédito aprobado sin cuotas todavía (normal si aún no se desembolsó)', sql: `select l.id k, 1 n from loan l where l.status='approved' and not exists (select 1 from installment i where i."loanId"=l.id)` },
  { area: 'Créditos', id: 'L2', severity: 'alta', title: 'Cantidad de cuotas distinta del plazo', sql: `select l.id k, count(i.id) n from loan l join installment i on i."loanId"=l.id where l.status in ('active','approved') group by l.id, l.term having count(i.id)<>l.term` },
  { area: 'Créditos', id: 'L3', severity: 'alta', title: 'Suma de cuotas distinta del total del crédito (más de $1)', sql: `select l.id k, 1 n from loan l join installment i on i."loanId"=l.id where l.status in ('active','approved') group by l.id, l."totalAmount" having abs(sum(i.amount::numeric)-l."totalAmount"::numeric)>1` },
  { area: 'Créditos', id: 'L4', severity: 'media', title: 'Crédito sin usuario (huérfano)', sql: `select l.id k, 1 n from loan l left join "user" u on u.id=l."userId" where u.id is null` },
  { area: 'Créditos', id: 'L5', severity: 'media', title: 'Crédito vigente de una persona sin identidad aprobada', sql: `select l.id k, 1 n from loan l left join profile p on p."userId"=l."userId" where l.status='active' and coalesce(p."kycStatus",'')<>'approved'` },
  { area: 'Créditos', id: 'L6', severity: 'media', title: 'Cuota vencida marcada como pendiente (fecha pasada)', sql: `select i.id k, 1 n from installment i where i.status='pending' and i."dueDate"::date < (now() at time zone 'America/Argentina/Buenos_Aires')::date - 1` },
  // ---- Desembolsos y pagos
  { area: 'Pagos', id: 'P1', severity: 'alta', title: 'Desembolso en cola sin cuenta destino válida', sql: `select d.id k, 1 n from disbursement d left join bank_account b on b.id=d."bankAccountId" where d.status in ('pending','processing','queued') and (b.id is null or (coalesce(b.cbu,'')='' and coalesce(b.cvu,'')=''))` },
  // La referencia la tipea el cliente y suele repetirse entre sus propias transferencias: no es prueba de duplicado.
  // Lo que importa: una cuota saldada por más de un pago acreditado (posible cobro de más o transferencia no recibida).
  { area: 'Pagos', id: 'P2', severity: 'alta', title: 'Cuota con más de un pago acreditado (posible cobro duplicado)', sql: `select i.id k, count(distinct p.id) n from installment i join payment p on (p."installmentId"=i.id or p."gatewayResponse"->'installment_ids' ? i.id) and p.status='paid' group by i.id having count(distinct p.id)>1` },
  { area: 'Pagos', id: 'P3', severity: 'alta', title: 'Mismo identificador externo en más de un pago', sql: `select "externalId" k, count(*) n from payment where coalesce("externalId",'')<>'' group by 1 having count(*)>1` },
  { area: 'Pagos', id: 'P4', severity: 'alta', title: 'Pago acreditado sin comprobante', sql: `select p.id k, 1 n from payment p left join payment_receipt r on r."paymentId"=p.id where p.status='paid' and r.id is null` },
  { area: 'Pagos', id: 'P5', severity: 'media', title: 'Más de un comprobante para el mismo pago y cuota', sql: `select r."paymentId"||':'||coalesce(r."installmentId",'') k, count(*) n from payment_receipt r where r."paymentId" is not null group by r."paymentId", r."installmentId" having count(*)>1` },
  { area: 'Pagos', id: 'P6', severity: 'media', title: 'Pagos pendientes con más de 30 días (links vencidos sin cerrar)', sql: `select id k, 1 n from payment where status='pending' and "createdAt" < now() - interval '30 days'` },
  { area: 'Pagos', id: 'P7', severity: 'media', title: 'Cuota pagada sin pago acreditado asociado', sql: `select i.id k, 1 n from installment i where i.status='paid' and not exists (select 1 from payment p where p."installmentId"=i.id and p.status='paid')` },
  // ---- BCRA
  { area: 'BCRA', id: 'B1', severity: 'media', title: 'Consulta BCRA con CUIL distinto del perfil de la persona', sql: `select b.id k, 1 n from bcra_check b join profile p on p."userId"=b."userId" where ${D('b.cuil')}<>'' and ${D('p.cuil')}<>'' and ${D('b.cuil')}<>${D('p.cuil')}` },
  { area: 'BCRA', id: 'B2', severity: 'media', title: 'Crédito aprobado o vigente sin consulta BCRA de la persona', sql: `select l.id k, 1 n from loan l where l.status in ('approved','active') and not exists (select 1 from bcra_check b where b."userId"=l."userId")` },
  // ---- Billetera
  { area: 'Billetera', id: 'W1', severity: 'alta', title: 'Saldo de billetera distinto del último movimiento', sql: `select a.id k, 1 n from wallet_account a join lateral (select m."balanceAfter" from wallet_movement m where m."walletId"=a.id order by m."createdAt" desc, m.id desc limit 1) lm on true where a.balance::numeric <> lm."balanceAfter"::numeric` },
  { area: 'Billetera', id: 'W2', severity: 'alta', title: 'Billetera con saldo negativo', sql: `select id k, 1 n from wallet_account where balance::numeric < 0` },
]

const mask = (k: string) => (k && k.length > 10 ? `${k.slice(0, 4)}…${k.slice(-4)}` : k ? `${k.slice(0, 3)}…` : '—')

async function main() {
  const url = resolveDatabaseUrl(envFile)
  console.log(`SOLO LECTURA. Host: ${hostOf(url)}\n`)
  const rows: { c: Check; count: number; sample: string[]; err?: string }[] = []
  await readOnly(url, async (q) => {
    for (const c of CHECKS) {
      await q('SAVEPOINT chk')
      try {
        const r = await q(c.sql)
        rows.push({ c, count: r.length, sample: r.slice(0, 5).map((x) => mask(String(x.k))) })
        await q('RELEASE SAVEPOINT chk')
      } catch (e) {
        await q('ROLLBACK TO SAVEPOINT chk')
        rows.push({ c, count: -1, sample: [], err: (e as Error).message.slice(0, 90) })
      }
    }
    const totals = await q(`select (select count(*)::int from "user") users, (select count(*)::int from profile) profiles, (select count(*)::int from kyc_verification) kyc, (select count(*)::int from loan) loans, (select count(*)::int from payment) payments, (select count(*)::int from wallet_account) wallets`)
    console.log('Totales:', JSON.stringify(totals[0]), '\n')
  })
  for (const r of rows) {
    const flag = r.count < 0 ? 'ERROR ' : r.count === 0 ? 'ok    ' : r.c.severity === 'alta' ? 'ALTA  ' : r.c.severity === 'media' ? 'media ' : 'baja  '
    console.log(`${flag} ${r.c.id.padEnd(4)} ${r.c.area.padEnd(10)} ${r.c.title}${r.count > 0 ? `  → ${r.count} caso(s) [${r.sample.join(', ')}]` : r.count < 0 ? `  → ${r.err}` : ''}`)
  }
  const bad = rows.filter((r) => r.count > 0)
  console.log(`\n${bad.length} control(es) con hallazgos de ${rows.length}. ${rows.filter((r) => r.count < 0).length} con error de consulta.`)
}
main().catch((e) => { console.error(e.message); process.exit(1) })
