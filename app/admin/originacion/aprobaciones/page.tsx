import { redirect } from 'next/navigation'

// Unificada en Solicitudes: misma lista, con riesgo y decisión en la fila.
export default function AprobacionesRedirect() {
  redirect('/admin/originacion/solicitudes')
}
