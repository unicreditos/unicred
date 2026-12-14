'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { runDeskAction } from '@/app/admin/actions'

const CHECKS = [
  ['front', 'DNI frente: legible y consistente con el perfil'],
  ['back', 'DNI dorso: legible y consistente con el perfil'],
  ['face', 'Selfie: rostro consistente con la foto del DNI'],
  ['liveness', 'Video: revisión humana de presencia y prueba de vida'],
] as const

export function ManualKycReview({ kycId }: { kycId: string }) {
  const router = useRouter()
  const [checks, setChecks] = useState<Record<string, boolean>>({})
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function decide(status: 'verified' | 'rejected') {
    setBusy(true)
    setMessage('')
    const result = await runDeskAction('decideKyc', { kycId, status, notes: note, manualChecks: checks })
    setBusy(false)
    if (!result.ok) return setMessage(result.error)
    setMessage(status === 'verified' ? 'Revisión manual aprobada.' : 'Revisión manual rechazada.')
    router.refresh()
  }
  return (
    <section className="uc-card" style={{ display: 'grid', gap: 12, padding: 16 }} aria-labelledby="manual-review-title">
      <div>
        <h2 id="manual-review-title" style={{ margin: 0, fontSize: 18 }}>Decisión de revisión documental</h2>
        <p className="uc-muted" style={{ margin: '6px 0 0' }}>Abrí los cuatro archivos en el visor anterior antes de decidir. Cada casilla es una atestación del operador, no un resultado automático.</p>
      </div>
      {CHECKS.map(([key, label]) => <label key={key} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}><input type="checkbox" checked={checks[key] === true} onChange={(event) => setChecks((current) => ({ ...current, [key]: event.target.checked }))} /><span>{label}</span></label>)}
      <label style={{ display: 'grid', gap: 6 }}>Notas de revisión<textarea className="uc-field" value={note} onChange={(event) => setNote(event.target.value)} rows={3} maxLength={1000} /></label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="uc-btn uc-primary" disabled={busy || CHECKS.some(([key]) => !checks[key]) || note.trim().length < 8} onClick={() => void decide('verified')}>Aprobar revisión manual</button>
        <button type="button" className="uc-btn" disabled={busy || note.trim().length < 8} onClick={() => void decide('rejected')}>Rechazar</button>
      </div>
      {message ? <p role="status" aria-live="polite">{message}</p> : null}
      <p className="uc-muted" style={{ fontSize: 12 }}>La aprobación habilita la identidad bajo responsabilidad del revisor y queda auditada. No se registra como verificación biométrica de Didit.</p>
    </section>
  )
}
