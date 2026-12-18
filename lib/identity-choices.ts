/**
 * Claves (CUIL/CUIT) candidatas para un DNI, sin repetidos.
 * La misma clave puede llegar con otro formato ("27-04602117-2" y "27046021172") o dos veces del padrón:
 * se compara solo por dígitos y se conserva la primera aparición.
 */
export function uniqueCuilChoices<T extends { cuil: string }>(rows: readonly T[]): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const row of rows) {
    const key = String(row?.cuil ?? '').replace(/\D/g, '')
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(row)
  }
  return out
}
