import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

/** 'use server' / 'use client' solo valen como PRIMERA sentencia: un import encima los desactiva sin avisar. */
const ROOT = fileURLToPath(new URL('../../', import.meta.url))
function walk(dir: string, out: string[] = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(p)
  }
  return out
}

describe('directivas de módulo', () => {
  it("'use server' y 'use client' están antes que cualquier import", () => {
    const offenders: string[] = []
    for (const dir of ['app', 'lib', 'components']) {
      for (const file of walk(join(ROOT, dir))) {
        const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
        const m = /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*(['"])use (server|client)\1/.exec(text)
        if (m) continue
        // Hay una directiva, pero no al principio (después de un import).
        if (/^import [^\n]*\n(?:[\s\S]*?\n)?\s*(['"])use (server|client)\1;?\s*$/m.test(text)) offenders.push(relative(ROOT, file))
      }
    }
    assert.deepEqual(offenders, [])
  })
})
