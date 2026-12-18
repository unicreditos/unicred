import { redirect } from 'next/navigation'

// Unificada en Solicitudes: misma lista, con riesgo y decisión en la fila.
export default function RevisionRedirect() {
  redirect('/admin/originacion/solicitudes')
}
