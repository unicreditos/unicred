// Revoca la aprobacion de identidad de una cuenta cuyo documento verificado NO es el de la persona del perfil
// (el DNI leido no coincide con el DNI que lleva el CUIL del perfil), y desverifica sus cuentas bancarias.
// Por defecto ENSAYO (ROLLBACK); --apply confirma. Exige respaldo previo y que el cruce siga vigente.
//   npx tsx scripts/revoke-identity-mismatch.ts --env-file .env.local --user-prefix <4> --user-suffix <4> --backup <ruta.json> --actor-note "<motivo>" [--apply]
import { writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { checkDniCuil } from '../lib/dni-cuil'
import { connect, hostOf, resolveDatabaseUrl } from './lib-ops-db'

const argv = process.argv.slice(2)
const opt = (n: string) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined)
const APPLY = argv.includes('--apply')

const REASON =
  'Los datos del documento verificado no coinciden con el DNI y el CUIL de tu perfil. Volvé a verificar tu identidad con tu propio documento.'

async function main() {
  const prefix = opt('--user-prefix')
  const suffix = opt('--user-suffix')
  const backup = opt('--backup')
  const note = opt('--actor-note')
  if (!prefix || !suffix || prefix.length < 4 || suffix.length < 4 || !backup || !note) {
    throw new Error('Faltan --user-prefix (4+), --user-suffix (4+), --backup y --actor-note.')
  }
  const url = resolveDatabaseUrl(opt('--env-file'))
  console.log(`${APPLY ? 'APLICA' : 'ENSAYO'}. Host: ${hostOf(url)}`)
  const c = await connect(url)
  try {
    await c.query('BEGIN')
    const profs = (
      await c.query(`select * from profile where "userId" like $1 and "userId" like $2 for update`, [`${prefix}%`, `%${suffix}`])
    ).rows
    if (profs.length !== 1) throw new Error(`El prefijo y sufijo deben identificar un solo perfil (encontrados: ${profs.length}).`)
    const prof = profs[0]
    const uid = prof.userId as string
    if (['admin', 'operator', 'superadmin', 'staff'].includes(String(prof.role))) throw new Error('Es una cuenta de personal: no se toca.')
    const kycs = (await c.query(`select * from kyc_verification where "userId"=$1 for update`, [uid])).rows
    if (kycs.length !== 1) throw new Error(`Se esperaba una verificacion (encontradas: ${kycs.length}).`)
    const kyc = kycs[0]
    if (kyc.status !== 'approved' && prof.kycStatus !== 'approved') throw new Error('La identidad no esta aprobada: no hay nada que revocar.')

    const check = checkDniCuil({ dni: prof.dni, cuil: prof.cuil, documentDni: kyc.dniNumber })
    if (!check.problems.includes('documento_distinto_del_cuil')) throw new Error('El documento coincide con el CUIL del perfil: no corresponde revocar.')

    const active = (
      await c.query(`select count(*)::int n from loan where "userId"=$1 and status in ('active','disbursed','approved','pending','under_review')`, [uid])
    ).rows[0].n
    if (active > 0) throw new Error(`La persona tiene ${active} credito(s) o solicitud(es) en curso: se resuelve a mano.`)

    const accounts = (await c.query(`select * from bank_account where "userId"=$1 for update`, [uid])).rows
    writeFileSync(
      backup,
      JSON.stringify({ at: new Date().toISOString(), profile: prof, kyc: { ...kyc, ocrData: undefined }, bankAccounts: accounts.map((a) => ({ ...a, extractedProfile: undefined, verificationData: a.verificationData })) }, null, 1),
    )

    const now = new Date()
    await c.query(
      `update kyc_verification set status='rejected', "cuilVerified"=false, "rejectionReason"=$2, "reviewedBy"='script:revoke-identity-mismatch', "reviewedAt"=$3, "updatedAt"=$3 where id=$1`,
      [kyc.id, REASON, now],
    )
    await c.query(`update profile set "kycStatus"='rejected', "updatedAt"=$2 where "userId"=$1`, [uid, now])
    const unverified = await c.query(`update bank_account set "isVerified"=false, "updatedAt"=$2 where "userId"=$1 and "isVerified"=true`, [uid, now])
    await c.query(
      `insert into admin_audit_log (id, "actorUserId", "actorEmail", action, "entityType", "entityId", "targetUserId", severity, summary, changes)
       values ($1, null, 'script:revoke-identity-mismatch', 'KYC_REVOKED_IDENTITY_MISMATCH', 'kyc_verification', $2, $3, 'warning', $4, $5::jsonb)`,
      [
        randomUUID(),
        kyc.id,
        uid,
        `Identidad revocada: el documento verificado no corresponde al DNI/CUIL del perfil. ${note}`,
        JSON.stringify({ problems: check.problems, previousStatus: kyc.status, bankAccountsUnverified: unverified.rowCount }),
      ],
    )
    console.log(`Identidad ${kyc.status} -> rejected; perfil ${prof.kycStatus} -> rejected; cuentas bancarias desverificadas: ${unverified.rowCount}; problemas: ${check.problems.join(', ')}.`)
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
