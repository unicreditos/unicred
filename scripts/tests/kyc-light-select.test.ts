import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, it } from 'node:test'

const root = join(import.meta.dirname, '..', '..')

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next' || name.startsWith('.')) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(p)
  }
  return out
}

// Archivos que necesitan el CONTENIDO de las capturas (persistirlas o servirlas). El resto debe usar kycLight.
const NEEDS_MEDIA = new Set([
  'lib/didit.ts', // persiste las capturas que baja de Didit
  'lib/customer/load.ts', // loadCustomerKyc: solo la pantalla de validacion del cliente, que muestra las fotos
])

describe('kyc_verification: las capturas (base64, ~1,5 MB por persona) no se leen si no hacen falta', () => {
  it('ninguna lectura de fila completa fuera de la lista de excepciones', () => {
    const offenders: string[] = []
    for (const dir of ['app', 'lib', 'components']) {
      for (const f of walk(join(root, dir))) {
        const rel = relative(root, f).replace(/\\/g, '/')
        if (NEEDS_MEDIA.has(rel)) continue
        if (/db\s*\.select\(\)\s*\.from\(kycVerification\)/.test(readFileSync(f, 'utf8'))) offenders.push(rel)
      }
    }
    assert.deepEqual(offenders, [], 'usar db.select(kycLight) de lib/kyc-columns.ts (o columnas puntuales) en vez de select() completo')
  })
  it('la presencia de una captura se calcula con octet_length, que no descomprime el contenido', () => {
    const facts = readFileSync(join(root, 'lib/loan-admin-facts.ts'), 'utf8')
    assert.doesNotMatch(facts, /coalesce\(length\(\$\{kycVerification\./)
    assert.match(readFileSync(join(root, 'lib/kyc-columns.ts'), 'utf8'), /octet_length/)
  })
})
