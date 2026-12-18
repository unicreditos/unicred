'use client'

import { useId, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { runDeskAction } from '@/app/admin/actions'
import { Icon } from '@/components/uc/icons'
import type { DeskRowAction } from '@/components/uc/grid-types'

/**
 * Botón de fila + diálogo de confirmación. Toda acción que cambia un crédito, un pago
 * o una identidad pasa por acá: resumen de lo que se va a hacer, nota (a veces
 * obligatoria) y confirmación explícita. El permiso lo vuelve a validar el servidor.
 */
export function DeskActionButton({ spec }: { spec: DeskRowAction }) {
  const router = useRouter()
  const dlg = useRef<HTMLDialogElement>(null)
  const [text, setText] = useState('')
  const [picked, setPicked] = useState(spec.choice?.options[0]?.value ?? '')
  const [error, setError] = useState<string | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [pending, start] = useTransition()
  const uid = useId()

  const minLength = spec.field?.minLength ?? (spec.field?.required ? 3 : 0)
  const missing = (Boolean(spec.field?.required) && text.trim().length < minLength) || (Boolean(spec.upload) && !file)

  function open() {
    setError(null)
    setText('')
    setFile(null)
    dlg.current?.showModal()
  }
  const close = () => dlg.current?.close()

  function confirm() {
    if (missing) return
    setError(null)
    start(async () => {
      let uploaded: Record<string, string> = {}
      if (spec.upload && file) {
        const fd = new FormData()
        for (const [k, v] of Object.entries(spec.upload.extra)) fd.append(k, v)
        fd.append('file', file)
        try {
          const up = await fetch(spec.upload.endpoint, { method: 'POST', body: fd })
          const json = (await up.json().catch(() => null)) as { ok?: boolean; id?: string; error?: string } | null
          if (!up.ok || !json?.ok || !json.id) {
            setError(json?.error ?? 'No se pudo subir el archivo.')
            return
          }
          uploaded = { [spec.upload.payloadKey]: json.id }
        } catch {
          setError('No se pudo subir el archivo. Revisá la conexión y reintentá.')
          return
        }
      }
      const payload = {
        ...spec.payload,
        ...uploaded,
        ...(spec.field ? { [spec.field.name]: text.trim() } : {}),
        ...(spec.choice ? { [spec.choice.name]: picked } : {}),
      }
      const res = await runDeskAction(spec.action, payload)
      if (res.ok) {
        toast.success(spec.success)
        close()
        router.refresh()
      } else {
        setError(res.error)
      }
    })
  }

  return (
    <>
      <button type="button" className="uc-row-action" onClick={open}>
        {spec.icon ? <Icon name={spec.icon} size="xs" /> : null}
        {spec.label}
      </button>
      <dialog
        ref={dlg}
        className="uc-dlg"
        aria-labelledby={`${uid}-t`}
        onClick={(e) => {
          if (e.target === dlg.current && !pending) close()
        }}
      >
        <header>
          <h2 id={`${uid}-t`}>{spec.title}</h2>
          {spec.sub ? <p>{spec.sub}</p> : null}
        </header>
        <div className="uc-body">
          {spec.warning ? (
            <div className="uc-req">
              <Icon name="alert" size="sm" />
              <span>{spec.warning}</span>
            </div>
          ) : null}
          {spec.summary?.length ? (
            <dl className="uc-kv-row">
              {spec.summary.map(([k, v]) => (
                <div key={k} style={{ display: 'contents' }}>
                  <dt style={{ color: 'var(--uc-text-muted)' }}>{k}</dt>
                  <dd style={{ margin: 0, fontWeight: 600 }}>{v}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          {spec.choice ? (
            <label className="uc-fl" htmlFor={`${uid}-c`}>
              {spec.choice.label}
              <select id={`${uid}-c`} className="uc-field" value={picked} onChange={(e) => setPicked(e.target.value)}>
                {spec.choice.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {spec.upload ? (
            <label className="uc-fl" htmlFor={`${uid}-u`}>
              {spec.upload.label} (obligatorio)
              <input id={`${uid}-u`} type="file" className="uc-field" accept={spec.upload.accept} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <span className="uc-note">Imagen (JPG, PNG, WebP) o PDF, hasta 6 MB.</span>
            </label>
          ) : null}
          {spec.field ? (
            <label className="uc-fl" htmlFor={`${uid}-f`}>
              {spec.field.label}
              {spec.field.required ? ' (obligatorio)' : ''}
              <textarea
                id={`${uid}-f`}
                className="uc-field"
                value={text}
                maxLength={300}
                placeholder={spec.field.placeholder}
                onChange={(e) => setText(e.target.value)}
              />
              {minLength > 3 ? <span className="uc-note">Mínimo {minLength} caracteres.</span> : null}
            </label>
          ) : null}
          {error ? (
            <p className="uc-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <footer>
          <button type="button" className="uc-btn" onClick={close} disabled={pending}>
            Cancelar
          </button>
          <button type="button" className="uc-btn uc-primary" onClick={confirm} disabled={pending || missing}>
            {pending ? 'Procesando…' : spec.confirmLabel}
          </button>
        </footer>
      </dialog>
    </>
  )
}
