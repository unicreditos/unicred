/**
 * Validación de CBU/CVU SIN red: estructura y dígitos verificadores (norma BCRA).
 * Sirve de contingencia cuando ArgenAPI no responde o no tiene saldo: no prueba que la cuenta exista ni quién es el titular,
 * pero descarta CBU mal tipeados antes de que un operador los valide a mano contra un comprobante bancario.
 */

const W1 = [7, 1, 3, 9, 7, 1, 3]
const W2 = [3, 9, 7, 1, 3, 9, 7, 1, 3, 9, 7, 1, 3]

function checkDigit(digits: number[], weights: number[]): number {
  const sum = digits.reduce((acc, d, i) => acc + d * weights[i], 0)
  return (10 - (sum % 10)) % 10
}

export type CbuOffline =
  | { ok: true; bankCode: string; branch: string; scheme: 'CBU' | 'CVU' }
  | { ok: false; reason: 'format' | 'block1' | 'block2' }

export function validateCbuOffline(raw: string | null | undefined): CbuOffline {
  const s = String(raw ?? '').replace(/\s|-/g, '')
  if (!/^\d{22}$/.test(s)) return { ok: false, reason: 'format' }
  const d = s.split('').map(Number)
  if (checkDigit(d.slice(0, 7), W1) !== d[7]) return { ok: false, reason: 'block1' }
  if (checkDigit(d.slice(8, 21), W2) !== d[21]) return { ok: false, reason: 'block2' }
  const bankCode = s.slice(0, 3)
  return { ok: true, bankCode, branch: s.slice(3, 7), scheme: bankCode === '000' ? 'CVU' : 'CBU' }
}

export const CBU_REASON_TEXT: Record<'format' | 'block1' | 'block2', string> = {
  format: 'Debe tener 22 dígitos numéricos.',
  block1: 'El primer dígito verificador (entidad y sucursal) no coincide: revisá los primeros 8 dígitos.',
  block2: 'El segundo dígito verificador (número de cuenta) no coincide: revisá los últimos 14 dígitos.',
}
