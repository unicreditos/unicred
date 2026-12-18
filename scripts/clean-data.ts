// Limpieza acotada de datos. Por defecto ENSAYO (transaccion con ROLLBACK). Con --apply confirma.
//  1) pagos 'pending' de mas de 30 dias -> 'expired' (link vencido que nunca se cerro)
//  2) perfiles sin usuario (huerfanos) y sus verificaciones KYC; antes guarda un respaldo JSON local (--backup <archivo>)
//   npx tsx scripts/clean-data.ts --env-file .env.local --backup <ruta.json> [--apply]
import { writeFileSync } from 'node:fs'
import { connect, hostOf, resolveDatabaseUrl } from './lib-ops-db'

const argv = process.argv.slice(2)
const opt = (n: string) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined)
const APPLY = argv.includes('--apply')

async function main() {
  const url = resolveDatabaseUrl(opt('--env-file'))
  const backup = opt('--backup')
  if (!backup) throw new Error('Falta --backup <archivo.json> (fuera del repo).')
  console.log(`${APPLY ? 'APLICA' : 'ENSAYO'}. Host: ${hostOf(url)}`)
  const c = await connect(url)
  try {
    await c.query('BEGIN')
    const allOrphans = (await c.query(`select p."userId" id from profile p left join "user" u on u.id=p."userId" where u.id is null`)).rows.map((r) => r.id as string)
    const refs = await c.query(`select table_name from information_schema.columns where table_schema='public' and column_name='userId' and table_name not in ('profile','kyc_verification')`)
    const held = new Set<string>()
    for (const r of refs.rows) for (const x of (await c.query(`select distinct "userId" id from "${r.table_name}" where "userId" = any($1)`, [allOrphans])).rows) held.add(x.id)
    const safe = allOrphans.filter((id) => !held.has(id))
    console.log(`Huerfanos: ${allOrphans.length}; con registros asociados (se conservan): ${held.size}; a limpiar: ${safe.length}`)
    const prof = (await c.query(`select * from profile where "userId" = any($1)`, [safe])).rows
    const kyc = (await c.query(`select * from kyc_verification where "userId" = any($1)`, [safe])).rows
    writeFileSync(backup, JSON.stringify({ at: new Date().toISOString(), profile: prof, kyc_verification: kyc }, null, 1))
    console.log(`Respaldo: ${prof.length} perfil(es), ${kyc.length} verificacion(es) -> archivo local`)

    const pay = await c.query(`update payment set status='expired' where status='pending' and "createdAt" < now() - interval '30 days'`)
    console.log(`Pagos pendientes >30 dias pasados a 'expired': ${pay.rowCount}`)
    const k = await c.query(`delete from kyc_verification where "userId" = any($1)`, [safe])
    const p = await c.query(`delete from profile where "userId" = any($1)`, [safe])
    console.log(`Borrados: ${k.rowCount} verificacion(es), ${p.rowCount} perfil(es) huerfano(s)`)
    if (APPLY) { await c.query('COMMIT'); console.log('CONFIRMADO.') } else { await c.query('ROLLBACK'); console.log('Ensayo: nada se guardo.') }
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e } finally { await c.end() }
}
main().catch((e) => { console.error(e.message); process.exit(1) })
