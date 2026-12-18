import { DataGrid } from '@/components/uc/data-grid'
import { NoAccess, PageHead } from '@/components/uc/blocks'
import type { GridRow } from '@/components/uc/grid-types'
import { auditAdminView, loadDeskChrome } from '@/lib/admin-desk/load'
import { bcraLatestPerClient } from '@/lib/admin-external'
import { bcraBadge } from '@/lib/uc/admin'

export const metadata = { title: 'BCRA / Riesgo' }
export const dynamic = 'force-dynamic'

/** Una sola vista del riesgo: última situación en la Central de Deudores de cada cliente, deuda, score y acceso al historial completo. */
export default async function RiesgoPage() {
  const { perms, userId } = await loadDeskChrome()
  const head = <PageHead title="BCRA / Riesgo" description="Última consulta de cada cliente en la Central de Deudores y su score interno. Abrí un cliente para ver todas las consultas e imprimir cada informe." />
  if (!perms.has('risk.read')) return <>{head}<NoAccess what="la información de riesgo" /></>
  await auditAdminView(userId, 'riesgo_bcra')
  const found = await bcraLatestPerClient().catch(() => [])
  const rows: GridRow[] = found.map((r) => {
    const sit = r.worstSituation == null ? 0 : Number(r.worstSituation)
    return {
      id: String(r.userId),
      cliente: { a: String(r.name || r.email || 'Cliente'), b: String(r.email || '') || undefined },
      q: `${r.name ?? ''} ${r.email ?? ''} ${r.cuil ?? ''}`,
      cuil: String(r.cuil ?? ''),
      sitKey: sit >= 3 ? '3' : String(sit),
      sit: bcraBadge(sit),
      deuda: r.totalDebt == null ? null : Number(r.totalDebt),
      entidades: r.entitiesCount == null ? null : Number(r.entitiesCount),
      score: r.computedScore == null ? null : Number(r.computedScore),
      consultas: Number(r.consultas ?? 0),
      ultima: r.createdAt ? new Date(String(r.createdAt)).toISOString() : null,
      acciones: [{ kind: 'link' as const, label: 'Historial', href: `/admin/originacion/bcra-historial/${encodeURIComponent(String(r.userId))}` }],
    }
  })
  return (
    <>
      {head}
      <DataGrid
        cfg={{
          id: 'riesgo',
          rows,
          pageSize: 15,
          sort: { key: 'ultima', dir: -1 },
          dateKey: 'ultima',
          dateLabel: 'Última consulta',
          searchKeys: ['q'],
          searchPlaceholder: 'Nombre, email o CUIL',
          chips: {
            label: 'Situación BCRA',
            key: 'sitKey',
            options: [
              { v: 'all', l: 'Todas' },
              { v: '1', l: 'Sit. 1' },
              { v: '2', l: 'Sit. 2' },
              { v: '3', l: 'Sit. 3 o peor' },
            ],
          },
          columns: [
            { key: 'cliente', label: 'Cliente', kind: 'stack' },
            { key: 'cuil', label: 'CUIL' },
            { key: 'sit', label: 'Situación', kind: 'badge', order: ['Sin consultar', 'Situación 1', 'Situación 2', 'Situación 3', 'Situación 4', 'Situación 5'] },
            { key: 'deuda', label: 'Deuda total', kind: 'money', align: 'r' },
            { key: 'entidades', label: 'Entidades', kind: 'num', align: 'r' },
            { key: 'score', label: 'Score interno', kind: 'num', align: 'r' },
            { key: 'consultas', label: 'Consultas', kind: 'num', align: 'r' },
            { key: 'ultima', label: 'Última consulta', kind: 'date' },
            { key: 'acciones', label: 'Acciones', kind: 'actions', align: 'r' },
          ],
          summary: { noun: 'clientes consultados' },
        }}
      />
    </>
  )
}
