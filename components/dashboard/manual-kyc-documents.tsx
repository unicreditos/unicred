'use client'

import { useState } from 'react'

const DOCS = [
  { kind: 'dni_front', label: 'DNI · frente', accept: 'image/jpeg,image/png,image/webp' },
  { kind: 'dni_back', label: 'DNI · dorso', accept: 'image/jpeg,image/png,image/webp' },
  { kind: 'selfie', label: 'Selfie actual', accept: 'image/jpeg,image/png,image/webp' },
  { kind: 'video', label: 'Video breve de prueba de vida', accept: 'video/mp4,video/webm' },
] as const

export function ManualKycDocuments() {
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  async function upload(kind: string, file?: File) {
    if (!file) return
    setBusy(kind)
    setMessage('')
    try {
      const data = new FormData()
      data.set('kind', kind)
      data.set('file', file)
      const response = await fetch('/api/kyc/manual-evidence', { method: 'POST', body: data })
      const result = await response.json()
      if (!response.ok || !result.ok) throw new Error(result.error || 'No se pudo cargar el archivo.')
      setMessage(`${DOCS.find((item) => item.kind === kind)?.label}: recibido para revisión.`)
    } catch (error) {
      setMessage((error as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="uc-card" style={{ display: 'grid', gap: 14, padding: 16 }} aria-labelledby="manual-kyc-title">
      <div>
        <h2 id="manual-kyc-title" style={{ margin: 0, fontSize: 18 }}>Documentos para revisión manual</h2>
        <p className="uc-muted" style={{ margin: '6px 0 0' }}>Subí imágenes nítidas del DNI y un selfie y video actuales. El equipo los revisará; enviar archivos no verifica tu identidad ni habilita créditos.</p>
      </div>
      {DOCS.map((doc) => (
        <label key={doc.kind} style={{ display: 'grid', gap: 6, fontWeight: 600 }}>
          {doc.label}
          <input type="file" accept={doc.accept} aria-label={doc.label} disabled={Boolean(busy)} onChange={(event) => { void upload(doc.kind, event.currentTarget.files?.[0]); event.currentTarget.value = '' }} />
          <span className="uc-muted" style={{ fontSize: 12 }}>{doc.kind === 'video' ? 'MP4 o WebM; máximo 30 MB.' : 'JPG, PNG o WebP; máximo 8 MB.'}</span>
        </label>
      ))}
      {busy ? <p role="status" className="uc-muted">Cargando documento…</p> : null}
      {message ? <p role="status" aria-live="polite">{message}</p> : null}
      <p className="uc-muted" style={{ fontSize: 12 }}>Tus archivos de identidad se almacenan de forma privada y solo los operadores autorizados pueden verlos, con registro de acceso.</p>
    </section>
  )
}
