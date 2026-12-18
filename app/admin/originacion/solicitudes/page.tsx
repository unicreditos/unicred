import { DataGrid } from '@/components/uc/data-grid'
import { Callout, Card, NoAccess, PageHead } from '@/components/uc/blocks'
import { Icon } from '@/components/uc/icons'
import type { GridRow, RowAction } from '@/components/uc/grid-types'
import { loadDesk } from '@/lib/admin-desk/load'
import { badge, bcraBadge, bcraByClient, clientCell, clientIndex, clientSearch, fullName, kycBadge } from '@/lib/uc/admin'
import { cuotaFrancesa, money } from '@/lib/uc/format'

export const metadata = { title: 'Solicitudes' }

const LABEL: Record<string, string> = { pending: 'En revisión', approved: 'Aprobada', rejected: 'Rechazada', cancelled: 'Anulada' }
const TONE = { pending: 'warning', approved: 'success', rejected: 'danger', cancelled: 'neutral' } as const
const ETAPA_ID = 'Validación de identidad'
const ETAPA_FIN = 'Revisión manual de finanzas'

/** Una sola bandeja de solicitudes: desde que entran hasta la decisión, con el riesgo a la vista y la decisión en la fila. */
export default async function SolicitudesPage() {
  const { state, perms } = await loadDesk()
  const head = <PageHead title="Solicitudes" description="Todas las solicitudes de crédito: riesgo, etapa y decisión en un solo lugar." />
  if (!perms.has('credits.read')) return <>{head}<NoAccess what="las solicitudes de crédito" /></>

  const idx = clientIndex(state)
  const bcra = bcraByClient(state)
  const products = new Map(state.products.map((p) => [p.id, p]))
  const pending = state.applications.filter((a) => a.status === 'pending')
  const stageOf = (clientId: string) => (idx.get(clientId)?.kycStatus === 'verified' ? 1 : 0)
  const count = [0, 1].map((s) => pending.filter((a) => stageOf(a.clientId) === s).length)
  const queued = state.disbursements.filter((d) => d.status === 'queued' || d.status === 'processing').length

  const rows: GridRow[] = state.applications.map((a) => {
    const c = idx.get(a.clientId)
    const p = products.get(a.productId)
    const income = c?.declaredIncome ?? 0
    const rci = income > 0 && p ? (cuotaFrancesa(a.amount, a.installments, p.tna) / income) * 100 : null
    const sit = bcra.get(a.clientId)?.sit
    const name = fullName(c)
    const summary: Array<[string, string]> = [
      ['Cliente', name],
      ['Importe', `${money(a.amount)} en ${a.installments} cuotas`],
      ['Score interno', c?.score ? String(c.score) : '—'],
    ]
    const actions: RowAction[] =
      a.status === 'pending'
        ? [
            ...(perms.has('credits.approve')
              ? ([
                  {
                    kind: 'desk',
                    label: 'Aprobar',
                    icon: 'check',
                    action: 'approveApplication',
                    payload: { applicationId: a.id },
                    title: 'Aprobar crédito',
                    sub: name,
                    summary,
                    warning: c?.kycStatus === 'verified' ? 'Se genera el desembolso pendiente.' : 'La identidad no está verificada: el sistema no deja aprobar.',
                    confirmLabel: 'Aprobar',
                    success: 'Crédito aprobado.',
                    field: { name: 'comment', label: 'Comentario del analista', placeholder: 'Motivo de la decisión' },
                  },
                ] as RowAction[])
              : []),
            ...(perms.has('credits.approve')
              ? ([
                  {
                    kind: 'desk',
                    label: 'Pedir información',
                    action: 'requestInformation',
                    payload: { applicationId: a.id },
                    title: 'Pedir información',
                    sub: name,
                    summary,
                    confirmLabel: 'Enviar pedido',
                    success: 'Pedido registrado. La solicitud sigue pendiente.',
                    field: { name: 'message', label: 'Qué falta', required: true, minLength: 8, placeholder: 'Ej.: recibo de sueldo de los últimos 3 meses' },
                  },
                ] as RowAction[])
              : []),
            ...(perms.has('credits.reject')
              ? ([
                  {
                    kind: 'desk',
                    label: 'Rechazar',
                    action: 'rejectApplication',
                    payload: { applicationId: a.id },
                    title: 'Rechazar solicitud',
                    sub: name,
                    summary,
                    confirmLabel: 'Rechazar',
                    success: 'Solicitud rechazada.',
                    field: { name: 'comment', label: 'Motivo del rechazo', required: true },
                    danger: true,
                  },
                ] as RowAction[])
              : []),
            { kind: 'link', label: 'Detalle', href: `/admin/originacion/solicitudes/${encodeURIComponent(a.id)}` },
          ]
        : [{ kind: 'link', label: 'Ver', href: `/admin/originacion/solicitudes/${encodeURIComponent(a.id)}` }]
    const etapa = a.status === 'pending' ? (stageOf(a.clientId) === 0 ? ETAPA_ID : ETAPA_FIN) : 'Cerrada'
    return {
      id: a.id,
      sol: `…${a.id.slice(-8)}`,
      cliente: clientCell(idx, a.clientId),
      q: clientSearch(idx, a.clientId),
      importe: a.amount,
      cuotas: a.installments,
      canal: a.merchantId ? 'Comercio' : 'Directo',
      kyc: kycBadge(c?.kycStatus ?? 'pending'),
      bcra: bcraBadge(sit),
      score: c?.score || null,
      rci: rci == null ? null : Math.round(rci * 10) / 10,
      etapaTxt: etapa,
      estadoKey: a.status,
      estado: badge(LABEL[a.status] ?? a.status, TONE[a.status] ?? 'neutral'),
      ingreso: a.createdAt,
      acc: actions,
    }
  })

  return (
    <>
      {head}
      <Card className="uc-flow" style={{ gridTemplateColumns: 'repeat(3,1fr)' }} aria-label="Flujo de estados del crédito">
        <div className="uc-step">
          <div className="uc-step-n">1</div>
          <h3>{ETAPA_ID}</h3>
          <div className="uc-cnt"><b className="uc-num">{count[0]}</b>solicitudes</div>
        </div>
        <div className="uc-step uc-manual">
          <div className="uc-step-n">2</div>
          <h3>{ETAPA_FIN}</h3>
          <div className="uc-cnt"><b className="uc-num">{count[1]}</b>solicitudes</div>
          <div className="uc-note">
            <Icon name="lock" size="xs" />
            <span>El scoring califica o rechaza solo lo claro (queda como decisión automática). Lo demás lo decide una persona de Finanzas, con comentario, y queda en Auditoría.</span>
          </div>
        </div>
        <div className="uc-step uc-money">
          <div className="uc-step-n">3</div>
          <h3>Desembolso</h3>
          <div className="uc-cnt"><b className="uc-num">{queued}</b>pendientes</div>
          <div className="uc-note">
            <Icon name="clip" size="xs" />
            <span>Se acredita cuando se transfiere el dinero al cliente.</span>
          </div>
        </div>
      </Card>
      <DataGrid
        cfg={{
          id: 'solicitudes',
          rows,
          pageSize: 15,
          sort: { key: 'ingreso', dir: -1 },
          dateKey: 'ingreso',
          dateLabel: 'Ingreso',
          searchKeys: ['sol', 'q'],
          searchPlaceholder: 'Cliente, DNI o N° de solicitud',
          chips: {
            label: 'Estado',
            key: 'estadoKey',
            options: [
              { v: 'all', l: 'Todas' },
              { v: 'abiertas', l: 'Abiertas', in: ['pending'] },
              { v: 'approved', l: 'Aprobadas' },
              { v: 'rejected', l: 'Rechazadas' },
            ],
          },
          selects: [
            { key: 'etapaTxt', label: 'Etapa', all: 'Etapa: todas' },
            { key: 'canal', label: 'Canal', all: 'Canal: todos' },
          ],
          columns: [
            { key: 'sol', label: 'N° de solicitud', kind: 'num' },
            { key: 'cliente', label: 'Cliente', kind: 'stack' },
            { key: 'importe', label: 'Importe', kind: 'money', align: 'r', amount: true },
            { key: 'cuotas', label: 'Cuotas', kind: 'num', align: 'c' },
            { key: 'canal', label: 'Canal' },
            { key: 'kyc', label: 'Identidad (KYC)', kind: 'badge', order: ['Verificado', 'En revisión', 'Pendiente', 'Rechazado', 'Vencido'] },
            { key: 'bcra', label: 'BCRA', kind: 'badge', order: ['Sin consultar', 'Situación 1', 'Situación 2', 'Situación 3', 'Situación 4', 'Situación 5'] },
            { key: 'score', label: 'Score', kind: 'num', align: 'r' },
            { key: 'rci', label: 'Cuota / ingreso', kind: 'pct', align: 'r' },
            { key: 'estado', label: 'Estado', kind: 'badge', order: ['En revisión', 'Aprobada', 'Rechazada', 'Anulada'] },
            { key: 'ingreso', label: 'Ingreso', kind: 'date' },
            { key: 'acc', label: 'Acción', kind: 'actions', align: 'r' },
          ],
          summary: { noun: 'solicitudes', sumKey: 'importe', sumLabel: 'solicitados' },
        }}
      />
      <div className="uc-section-gap" />
      <Callout icon="clock" title="El plazo corre desde el ingreso">
        Ordená por Ingreso para revisar primero lo más antiguo.
      </Callout>
    </>
  )
}
