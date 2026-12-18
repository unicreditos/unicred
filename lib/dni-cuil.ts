// Regla DNI <-> CUIL/CUIT de una persona. Funciones puras, sin dependencias.
//
// El CUIL/CUIT de una persona humana tiene 11 digitos:  PP DDDDDDDD V
//   PP        = prefijo (20, 23, 24 o 27)
//   DDDDDDDD  = el DNI, completado con ceros a la izquierda hasta 8 digitos
//   V         = digito verificador (modulo 11)
// Por eso el DNI SIEMPRE esta dentro del CUIL: se compara contra los 8 digitos centrales, nunca contra los ultimos digitos.
// Los CUIT de empresas (30, 33, 34) no llevan DNI y quedan fuera de esta regla.

export const PERSON_CUIL_PREFIXES = ['20', '23', '24', '27'] as const
const COMPANY_PREFIXES = ['30', '33', '34']

export function onlyDigits(value: unknown): string {
  return String(value ?? '').replace(/\D/g, '')
}

export function cuilCheckDigit(first10: string): number {
  const factors = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]
  const sum = factors.reduce((acc, f, i) => acc + f * Number(first10[i]), 0)
  const mod = sum % 11
  return mod === 0 ? 0 : mod === 1 ? 9 : 11 - mod
}

export function isCompanyCuit(value: unknown): boolean {
  const n = onlyDigits(value)
  return n.length === 11 && COMPANY_PREFIXES.includes(n.slice(0, 2))
}

/** 11 digitos, prefijo de persona y digito verificador correcto. */
export function isValidPersonCuil(value: unknown): boolean {
  const n = onlyDigits(value)
  if (n.length !== 11) return false
  if (!(PERSON_CUIL_PREFIXES as readonly string[]).includes(n.slice(0, 2))) return false
  return cuilCheckDigit(n.slice(0, 10)) === Number(n[10])
}

/** Los 8 digitos centrales (el DNI con ceros a la izquierda), o null si no es un CUIL de persona de 11 digitos. */
export function dniInCuil(value: unknown): string | null {
  const n = onlyDigits(value)
  if (n.length !== 11) return null
  if (!(PERSON_CUIL_PREFIXES as readonly string[]).includes(n.slice(0, 2))) return null
  return n.slice(2, 10)
}

/** Dos DNI son el mismo si coinciden sin ceros a la izquierda (un DNI de 7 digitos es el mismo con un 0 delante). */
export function sameDni(a: unknown, b: unknown): boolean {
  const x = onlyDigits(a).replace(/^0+/, '')
  const y = onlyDigits(b).replace(/^0+/, '')
  return x.length >= 6 && x === y
}

export type DniCuilProblem =
  | 'cuil_invalido' // largo, prefijo o digito verificador incorrectos
  | 'cuil_no_contiene_dni' // el DNI del perfil no es el que lleva el CUIL
  | 'documento_distinto_del_cuil' // el DNI leido del documento no es el que lleva el CUIL
  | 'documento_distinto_del_dni' // el DNI leido del documento no es el DNI del perfil

export type DniCuilCheck = {
  ok: boolean
  /** false = faltan datos para comparar (no es un error por si solo). */
  comparable: boolean
  problems: DniCuilProblem[]
  message: string | null
}

const MESSAGES: Record<DniCuilProblem, string> = {
  cuil_invalido: 'El CUIL no es válido (largo, prefijo o dígito verificador).',
  cuil_no_contiene_dni: 'El DNI del perfil no coincide con el DNI que lleva el CUIL (los 8 dígitos centrales).',
  documento_distinto_del_cuil: 'El DNI del documento verificado no coincide con el DNI que lleva el CUIL del perfil.',
  documento_distinto_del_dni: 'El DNI del documento verificado no coincide con el DNI del perfil.',
}

export function dniCuilMessage(problems: readonly DniCuilProblem[]): string | null {
  return problems.length ? problems.map((p) => MESSAGES[p]).join(' ') : null
}

/**
 * Cruza lo que declara el perfil (dni, cuil) con lo que leyo el documento (documentDni).
 * Cada dato ausente simplemente no se compara; lo presente tiene que ser coherente con el resto.
 */
export function checkDniCuil(input: { dni?: unknown; cuil?: unknown; documentDni?: unknown }): DniCuilCheck {
  const dni = onlyDigits(input.dni)
  const cuil = onlyDigits(input.cuil)
  const doc = onlyDigits(input.documentDni)
  if (cuil && isCompanyCuit(cuil)) return { ok: true, comparable: false, problems: [], message: null }

  const problems: DniCuilProblem[] = []
  let comparisons = 0
  const inCuil = cuil ? dniInCuil(cuil) : null

  if (cuil) {
    comparisons++
    if (!isValidPersonCuil(cuil)) problems.push('cuil_invalido')
  }
  if (cuil && dni && inCuil) {
    comparisons++
    if (!sameDni(dni, inCuil)) problems.push('cuil_no_contiene_dni')
  }
  if (doc && cuil && inCuil) {
    comparisons++
    if (!sameDni(doc, inCuil)) problems.push('documento_distinto_del_cuil')
  }
  if (doc && dni) {
    comparisons++
    if (!sameDni(doc, dni)) problems.push('documento_distinto_del_dni')
  }
  return { ok: problems.length === 0, comparable: comparisons > 0, problems, message: dniCuilMessage(problems) }
}

/** Para sugerir el DNI de un perfil que solo tiene CUIL: solo si el CUIL es valido. Nunca al reves (el prefijo no se puede deducir). */
export function dniFromValidCuil(value: unknown): string | null {
  return isValidPersonCuil(value) ? (dniInCuil(value)?.replace(/^0+/, '') ?? null) : null
}
