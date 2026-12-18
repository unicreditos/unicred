import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { normalizeDeclaredMime, sniffMime } from '../../lib/file-sniff'

const u = (...n: number[]) => Uint8Array.from(n)

describe('tipo real de archivo por firma', () => {
  it('reconoce PDF, JPG, PNG y WEBP', () => {
    assert.equal(sniffMime(u(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31)), 'application/pdf')
    assert.equal(sniffMime(u(0xff, 0xd8, 0xff, 0xe0)), 'image/jpeg')
    assert.equal(sniffMime(u(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0)), 'image/png')
    assert.equal(sniffMime(u(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50)), 'image/webp')
  })

  it('rechaza ejecutables, HTML, SVG, RIFF que no es WEBP y vacíos', () => {
    assert.equal(sniffMime(u(0x4d, 0x5a, 0x90, 0)), null)
    assert.equal(sniffMime(Buffer.from('<html><script>1</script>')), null)
    assert.equal(sniffMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), null)
    assert.equal(sniffMime(u(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45)), null)
    assert.equal(sniffMime(u()), null)
  })

  it('normaliza el tipo declarado', () => {
    assert.equal(normalizeDeclaredMime('image/png; charset=binary'), 'image/png')
    assert.equal(normalizeDeclaredMime(' IMAGE/JPG '), 'image/jpeg')
  })
})
