import { redirect } from 'next/navigation'

// Unificada en BCRA / Riesgo: misma lista (última consulta por cliente) con el acceso al historial completo.
export default function BcraHistorialRedirect() {
  redirect('/admin/originacion/riesgo')
}
